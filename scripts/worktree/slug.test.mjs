// O nome de uma worktree: o WORKTREE_SLUG do .env.local dela, ou o do diretorio.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const LIB = fileURLToPath(new URL("./lib.sh", import.meta.url));
const CADDY = fileURLToPath(new URL("./caddy.sh", import.meta.url));

/** Um repositorio de mentira com a worktree principal e duas secundarias. */
function repository(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "braid-slug-")));
  const main = join(root, "principal");
  const git = (...args) => execFileSync("git", ["-C", main, ...args], { stdio: "pipe" });
  try {
    mkdirSync(main);
    git("init", "-q");
    git("-c", "user.email=a@b.test", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "inicio");
    const worktrees = ["T3-um", "dois"].map((name) => {
      git("worktree", "add", "-q", "-b", name, join(root, name));
      return join(root, name);
    });
    run({ main, worktrees });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const lib = (cwd, command) => execFileSync("bash", ["-c", `source '${LIB}'; ${command}`], { cwd, encoding: "utf8" });

test("sem .env.local o nome e o do diretorio", () => {
  repository(({ worktrees: [first] }) => {
    assert.equal(lib(first, "worktree_slug"), "t3-um");
    assert.deepEqual(lib(first, "worktree_slugs").trim().split("\n"), ["main", "t3-um", "dois"]);
  });
});

test("o WORKTREE_SLUG gravado renomeia a worktree nos tres lugares, e a principal continua main", () => {
  repository(({ main, worktrees: [first, second] }) => {
    writeFileSync(join(main, ".env.local"), "WORKTREE_SLUG=outra\n");
    writeFileSync(join(first, ".env.local"), "WORKTREE_SLUG=Nome Novo\nWEB_PORT=3100\nAPI_PORT=3101\nAUTH_PORT=3102\n");

    assert.equal(lib(first, "worktree_slug"), "nome-novo");
    assert.deepEqual(lib(second, "worktree_slugs").trim().split("\n"), ["main", "nome-novo", "dois"]);
    const status = execFileSync("bash", [CADDY, "status"], { cwd: second, encoding: "utf8" });
    assert.match(status, /https:\/\/nome-novo\.braid\.local:/);
    assert.doesNotMatch(status, /t3-um/);
  });
});

test("dois nomes iguais ganham sufixo", () => {
  repository(({ worktrees: [first] }) => {
    writeFileSync(join(first, ".env.local"), "WORKTREE_SLUG=dois\n");
    assert.deepEqual(lib(first, "worktree_slugs").trim().split("\n"), ["main", "dois", "dois-2"]);
  });
});
