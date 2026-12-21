// A porta interna do auth (ADR 0061): cada worktree tem a sua, e o proxy local de desenvolvimento (Caddy) nao chega a ela.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const LIB = fileURLToPath(new URL("./lib.sh", import.meta.url));
const CADDY = fileURLToPath(new URL("./caddy.sh", import.meta.url));

/** Um repositorio de mentira com a worktree principal e duas secundarias. */
function repository(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "braid-porta-")));
  const main = join(root, "principal");
  const git = (...args) => execFileSync("git", ["-C", main, ...args], { stdio: "pipe" });
  try {
    mkdirSync(main);
    git("init", "-q");
    git("-c", "user.email=a@b.test", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "inicio");
    const worktrees = ["um", "dois"].map((name) => {
      git("worktree", "add", "-q", "-b", name, join(root, name));
      return join(root, name);
    });
    run({ root, main, worktrees });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** O que o `provision-env.sh` faz para escolher a porta de uma worktree. */
const choosePort = (cwd) =>
  Number(
    execFileSync("bash", ["-c", `source '${LIB}'; RESERVED_PORTS="$(reserved_ports | tr '\\n' ' ')"; find_auth_internal_port`], {
      cwd,
      encoding: "utf8",
    }),
  );

test("cada worktree ganha uma porta interna propria, na faixa dela e nunca a da principal", () => {
  repository(({ worktrees: [first, second] }) => {
    const firstPort = choosePort(first);
    writeFileSync(join(first, ".env.local"), `AUTH_INTERNAL_PORT=${firstPort}\n`);
    const secondPort = choosePort(second);

    for (const port of [firstPort, secondPort]) assert.ok(port > 3700 && port <= 3799, String(port));
    assert.notEqual(secondPort, firstPort);
  });
});

test("o Caddy de desenvolvimento aponta para a porta publica do auth, e nunca para a interna", () => {
  repository(({ root, main, worktrees: [first] }) => {
    writeFileSync(join(main, "Caddyfile.tmpl"), "@@TABLE@@\n@@SITES@@\n");
    writeFileSync(join(first, ".env.local"), "WEB_PORT=4100\nAPI_PORT=4101\nAUTH_PORT=4102\nAUTH_INTERNAL_PORT=3788\n");
    // Um caddy e um curl de mentira: gerar o arquivo nao toca no Caddy desta maquina.
    const bin = join(root, "bin");
    mkdirSync(bin);
    for (const [name, status] of [["caddy", 0], ["curl", 1]]) {
      writeFileSync(join(bin, name), `#!/usr/bin/env bash\nexit ${status}\n`);
      chmodSync(join(bin, name), 0o755);
    }

    execFileSync("bash", [CADDY, "sync"], { cwd: first, stdio: "pipe", env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });

    const generated = readFileSync(join(main, "Caddyfile"), "utf8");
    assert.match(generated, /reverse_proxy 127\.0\.0\.1:4102/);
    assert.doesNotMatch(generated, /3788|37\d\d/);
  });
});
