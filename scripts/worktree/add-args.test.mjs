import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./add-args.sh", import.meta.url));
let repo;

before(() => {
  repo = mkdtempSync(join(tmpdir(), "braid-add-args-"));
  const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
  git("branch", "existe");
});
after(() => rmSync(repo, { recursive: true, force: true }));

// [buscar, ...argumentos entregues ao git worktree add]
function resolve(path, ...args) {
  const out = execFileSync("bash", ["-c", 'source "$1"; shift; worktree_add_args "$@"; printf "%s\\n" "$WORKTREE_ADD_FETCH" "${WORKTREE_ADD_ARGS[@]}"', "_", SCRIPT, path, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
  const [fetch, ...rest] = out.trimEnd().split("\n");
  return { fetch: fetch === "1", args: rest };
}

test("-b sem ponto de partida parte da origin/main, sem seguir a branch", () => {
  assert.deepEqual(resolve("../nova", "-b", "nova"), { fetch: true, args: ["--no-track", "-b", "nova", "origin/main"] });
});

test("--detach e -d partem da origin/main e NAO levam --no-track (o git recusa)", () => {
  for (const flag of ["--detach", "-d"]) assert.deepEqual(resolve("../nova", flag), { fetch: true, args: [flag, "origin/main"] });
});

test("um ponto de partida explicito vence, inclusive '-' (a checkout anterior)", () => {
  assert.deepEqual(resolve("../nova", "-b", "nova", "-"), { fetch: false, args: ["-b", "nova", "-"] });
  assert.deepEqual(resolve("../nova", "-b", "nova", "abc123"), { fetch: false, args: ["-b", "nova", "abc123"] });
});

test("o motivo de --lock --reason nao conta como ponto de partida", () => {
  assert.deepEqual(resolve("../nova", "-b", "nova", "--lock", "--reason", "revisao"), {
    fetch: true,
    args: ["--no-track", "-b", "nova", "--lock", "--reason", "revisao", "origin/main"],
  });
});

test("sem -b, a branch implicita (nome da pasta) tambem parte da origin/main", () => {
  assert.deepEqual(resolve("../nova"), { fetch: true, args: ["-b", "nova", "--no-track", "origin/main"] });
});

test("sem -b, uma branch que ja existe com o nome da pasta e usada como esta", () => {
  assert.deepEqual(resolve("../existe"), { fetch: false, args: [] });
});

test("operando colado de -b/-B conta como branch nova e nao recebe outro -b", () => {
  assert.deepEqual(resolve("../fresh", "-Btopic"), { fetch: true, args: ["--no-track", "-Btopic", "origin/main"] });
  assert.deepEqual(resolve("../fresh", "-btopic"), { fetch: true, args: ["--no-track", "-btopic", "origin/main"] });
});

test("-d agrupado (-fd) destaca o HEAD: origin/main, sem -b nem --no-track", () => {
  assert.deepEqual(resolve("../fresh", "-fd"), { fetch: true, args: ["-fd", "origin/main"] });
});
