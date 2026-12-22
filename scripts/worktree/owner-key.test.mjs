// A chave de acesso do dono da maquina de uma worktree (ADR 0037): `owner-key.sh` a cria ou reaproveita para o admin, grava no
// `.env.local` (onde antes gravava o id do dono) e nunca a imprime nem a passa em argumento.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./owner-key.sh", import.meta.url));
const KEY = "bak_chave-nova-do-admin-da-worktree";

/** Uma worktree de mentira com um `pnpm` de mentira que responde como a CLI do auth e anota o que recebeu. */
function worktree(answer, run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "braid-chave-dono-")));
  const main = join(root, "principal");
  const tree = join(root, "arvore");
  const bin = join(root, "bin");
  const git = (...args) => execFileSync("git", ["-C", main, ...args], { stdio: "pipe" });
  try {
    mkdirSync(main);
    mkdirSync(bin);
    git("init", "-q");
    git("-c", "user.email=a@b.test", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "inicio");
    git("worktree", "add", "-q", "-b", "arvore", tree);
    const record = join(root, "chamada.json");
    writeFileSync(
      join(bin, "pnpm"),
      `#!/usr/bin/env bash\nnode -e 'require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ argv: process.argv.slice(2), current: process.env.BRAID_OWNER_ACCESS_KEY ?? null }))' "${record}" "$@"\n${answer}\n`,
    );
    chmodSync(join(bin, "pnpm"), 0o755);
    const exec = () =>
      spawnSync("bash", [SCRIPT, "admin@admin.com"], {
        cwd: tree,
        encoding: "utf8",
        env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, BRAID_OWNER_ACCESS_KEY: "" },
      });
    run({ tree, exec, called: () => JSON.parse(readFileSync(record, "utf8")), env: () => readFileSync(join(tree, ".env.local"), "utf8") });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const issued = `printf 'status=issued\\nuserId=u1\\nkey=${KEY}\\n'`;
const reused = `printf 'status=reused\\nuserId=u1\\n'`;

test("sem chave na maquina cria uma para o admin e grava no .env.local, no lugar do id antigo, sem imprimi-la", () => {
  worktree(issued, ({ tree, exec, called, env }) => {
    writeFileSync(join(tree, ".env.local"), "WEB_PORT=4100\nMCP_OWNER_USER_ID=id-antigo\nAGENT_BOX_LOCAL_OWNER_USER_ID=id-antigo\n");

    const result = exec();

    assert.equal(result.status, 0, result.stderr);
    assert.match(env(), new RegExp(`^BRAID_OWNER_ACCESS_KEY=${KEY}$`, "m"));
    assert.match(env(), /^WEB_PORT=4100$/m);
    assert.doesNotMatch(env(), /OWNER_USER_ID|id-antigo/);
    assert.equal((statSync(join(tree, ".env.local")).mode & 0o777).toString(8), "600");
    assert.match(result.stdout, /^owner-key=issued$/m);
    assert.ok(!(result.stdout + result.stderr).includes(KEY), "a chave nao vai ao terminal nem ao log");
    assert.deepEqual(called().argv.slice(-3), ["owner-key", "--email", "admin@admin.com"]);
    assert.ok(!JSON.stringify(called().argv).includes("bak_"), "a chave nunca vai em argumento");
  });
});

test("com a chave ainda valida, reaproveita: o arquivo guarda a mesma e nenhuma e criada", () => {
  worktree(reused, ({ tree, exec, called, env }) => {
    writeFileSync(join(tree, ".env.local"), "BRAID_OWNER_ACCESS_KEY=bak_ja-guardada\nWEB_PORT=4100\n");

    const result = exec();

    assert.equal(result.status, 0, result.stderr);
    assert.match(env(), /^BRAID_OWNER_ACCESS_KEY=bak_ja-guardada$/m);
    assert.match(result.stdout, /^owner-key=reused$/m);
    assert.ok(!result.stdout.includes("bak_ja-guardada"));
    // A chave guardada chega a CLI pelo ambiente (nunca por argumento) para ela conferir se ainda vale.
    assert.equal(called().current, "bak_ja-guardada");
  });
});

test("a CLI que falha deixa o .env.local como estava e o script falha", () => {
  worktree("echo 'active user not found' >&2; exit 1", ({ tree, exec, env }) => {
    writeFileSync(join(tree, ".env.local"), "WEB_PORT=4100\nMCP_OWNER_USER_ID=id-antigo\n");

    const result = exec();

    assert.notEqual(result.status, 0);
    assert.doesNotMatch(env(), /BRAID_OWNER_ACCESS_KEY/);
    assert.match(env(), /^WEB_PORT=4100$/m);
  });
});

test("uma resposta sem chave nova nem reaproveitada nao grava nada", () => {
  worktree("printf 'status=issued\\nuserId=u1\\n'", ({ tree, exec, env }) => {
    writeFileSync(join(tree, ".env.local"), "WEB_PORT=4100\n");

    const result = exec();

    assert.notEqual(result.status, 0);
    assert.doesNotMatch(env(), /BRAID_OWNER_ACCESS_KEY/);
  });
});

test("na worktree principal nao faz nada: o dono dela e a chave que a pessoa guarda", () => {
  worktree(issued, ({ tree, exec }) => {
    const main = join(tree, "..", "principal");
    const result = spawnSync("bash", [SCRIPT, "admin@admin.com"], { cwd: main, encoding: "utf8" });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /principal/);
    assert.ok(exec);
  });
});
