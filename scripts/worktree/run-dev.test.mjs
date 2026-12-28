import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
let dir;
let server;
let port;

const script = (file, content) => {
  writeFileSync(join(dir, file), `#!/bin/bash\n${content}\n`);
  chmodSync(join(dir, file), 0o755);
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "braid-run-dev-"));
  mkdirSync(join(dir, "bin"));
  copyFileSync(join(HERE, "run-dev.sh"), join(dir, "run-dev.sh"));
  // O stop-dev.sh de verdade encerraria o app desta worktree.
  script("stop-dev.sh", 'echo "stop-dev chamado"');
  // O servidor so escuta: a conexao que os testes abrem e que conta como uso.
  server = createServer((socket) => socket.on("error", () => {})).listen(0, "127.0.0.1");
  await new Promise((ready) => server.once("listening", ready));
  port = server.address().port;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

function run(app, env = {}) {
  script("bin/pnpm", app);
  const child = spawn("bash", [join(dir, "run-dev.sh"), String(port)], {
    env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, BRAID_DEV_IDLE_S: "2", BRAID_DEV_POLL_S: "0.2", ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  const done = new Promise((resolve) => child.on("close", (code) => resolve({ code, output })));
  return { child, done };
}

test("com uma conexao aberta o app continua; o vigia o para depois do prazo sem nenhuma", { timeout: 90_000 }, async () => {
  const page = connect(port, "127.0.0.1");
  await new Promise((ready) => page.once("connect", ready));
  const app = run("exec sleep 80");
  await sleep(3_500);
  assert.equal(app.child.exitCode, null, "a aba aberta conta como uso");
  // Sem o TIME_WAIT, que contaria como uso por mais um minuto.
  page.resetAndDestroy();
  const { output } = await app.done;
  assert.match(output, /parando para liberar memoria[\s\S]*stop-dev chamado/);
});

test("sem prazo, o app nao e parado; quando ele termina, o script termina junto com o codigo dele", async () => {
  const { code, output } = await run("sleep 3; exit 5", { BRAID_DEV_IDLE_S: "0", BRAID_DEV_POLL_S: "20" }).done;
  assert.equal(code, 5);
  assert.equal(output, "");
});

test("SIGTERM encerra o app", async () => {
  const app = run("exec sleep 30");
  await sleep(500);
  app.child.kill("SIGTERM");
  assert.equal((await app.done).code, 143);
});
