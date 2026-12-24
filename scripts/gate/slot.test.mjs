import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const SLOT = join(dirname(fileURLToPath(import.meta.url)), "slot.sh");
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "braid-slot-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// O teste roda dentro da bateria, que segura uma vaga: sem tirar a marca, nenhuma fila seria exercitada.
function env(extra = {}) {
  const { BRAID_SLOT_HELD: _held, GITHUB_ACTIONS: _actions, ...clean } = process.env;
  return { ...clean, BRAID_SLOT_DIR: join(dir, "slots"), BRAID_HEAVY_SLOTS: "1", BRAID_SLOT_MIN_FREE_MB: "0", ...extra };
}

function start(args, extra) {
  const child = spawn("bash", [SLOT, ...args], { env: env(extra), stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const done = new Promise((resolve) => child.on("close", (code) => resolve({ code, stderr })));
  return { child, done, stderr: () => stderr };
}

async function until(condition, what) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return;
    await sleep(50);
  }
  assert.fail(`nao aconteceu: ${what}`);
}

const log = () => (existsSync(join(dir, "log")) ? readFileSync(join(dir, "log"), "utf8").trim().split("\n") : []);
const task = (name, seconds) => ["sh", "-c", `echo +${name} >> ${dir}/log; sleep ${seconds}; echo -${name} >> ${dir}/log`];

test("com uma vaga, duas tarefas pesadas nunca rodam juntas", async () => {
  const first = start(task("a", 0.5));
  await until(() => log().includes("+a"), "a primeira comecar");
  const second = start(task("b", 0.1));
  await Promise.all([first.done, second.done]);
  assert.deepEqual(log(), ["+a", "-a", "+b", "-b"]);
  assert.match(second.stderr(), /\[fila\]/);
});

test("com duas vagas, as duas rodam ao mesmo tempo", async () => {
  const both = ["a", "b"].map((name) => start(task(name, 0.6), { BRAID_HEAVY_SLOTS: "2" }));
  await Promise.all(both.map((each) => each.done));
  assert.deepEqual(log().slice(0, 2).sort(), ["+a", "+b"]);
});

test("a tarefa rapida nao espera a pesada", async () => {
  const heavy = start(task("pesada", 3));
  await until(() => log().includes("+pesada"), "a pesada comecar");
  await start(["--quick", ...task("rapida", 0)]).done;
  assert.deepEqual(log(), ["+pesada", "+rapida", "-rapida"]);
  heavy.child.kill("SIGTERM");
  await heavy.done;
});

test("devolve o codigo de saida e os argumentos do comando como vieram", () => {
  const result = spawnSync("bash", [SLOT, "sh", "-c", 'printf "%s|" "$@"; exit 7', "sh", "a b", "--filter=!@repo/x"], {
    env: env(),
    encoding: "utf8",
  });
  assert.equal(result.status, 7);
  assert.equal(result.stdout, "a b|--filter=!@repo/x|");
});

test("dentro de uma vaga, outra chamada nao pede vaga", () => {
  const result = spawnSync("bash", [SLOT, "bash", SLOT, "echo", "dentro"], { env: env(), encoding: "utf8", timeout: 10_000 });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), "dentro");
});

test("SIGTERM encerra o comando e libera a vaga", async () => {
  const running = start(["sh", "-c", `echo +a >> ${dir}/log; exec sleep 30`]);
  await until(() => log().includes("+a"), "a tarefa comecar");
  running.child.kill("SIGTERM");
  assert.notEqual((await running.done).code, 0);
  assert.equal((await start(["true"]).done).code, 0);
});

test("processo que o comando deixa para tras nao segura a vaga", async () => {
  const leaving = spawnSync("bash", [SLOT, "sh", "-c", "sleep 20 >/dev/null 2>&1 & echo $!"], { env: env(), encoding: "utf8" });
  const orphan = Number(leaving.stdout.trim());
  try {
    const next = spawnSync("bash", [SLOT, "true"], { env: env(), timeout: 5_000 });
    assert.equal(next.status, 0);
  } finally {
    process.kill(orphan);
  }
});

test("tarefa pesada espera memoria livre, e a rapida nao", async () => {
  const meminfo = join(dir, "meminfo");
  const write = (available) => writeFileSync(meminfo, `MemTotal: 40000000 kB\nMemAvailable: ${available} kB\n`);
  write(1_000_000);
  const memory = { BRAID_MEMINFO: meminfo, BRAID_SLOT_MIN_FREE_MB: "4096" };
  const heavy = start(task("pesada", 0), memory);
  await until(() => heavy.stderr().includes("pouca memoria"), "o aviso de memoria");
  assert.equal((await start(["--quick", "true"], memory).done).code, 0);
  assert.deepEqual(log(), []);
  write(9_000_000);
  assert.equal((await heavy.done).code, 0);
  assert.deepEqual(log(), ["+pesada", "-pesada"]);
});

test("passado o prazo, a falta de memoria deixa de segurar a tarefa", async () => {
  const meminfo = join(dir, "meminfo");
  writeFileSync(meminfo, "MemTotal: 40000000 kB\nMemAvailable: 1000 kB\n");
  const late = start(["true"], { BRAID_MEMINFO: meminfo, BRAID_SLOT_MIN_FREE_MB: "4096", BRAID_SLOT_MEMORY_WAIT: "2" });
  assert.equal((await late.done).code, 0);
});
