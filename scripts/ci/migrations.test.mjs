// A checagem de migration publicada (#553), rodada como o CI a roda: a linha de comando, num repositorio git de verdade.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "migrations.mjs");
const PUBLICADA = "packages/domain/migrations/0000_inicial.sql";

function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "user.name=teste", "-c", "user.email=teste@exemplo.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

function escrever(repo, path, text) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

/** Um repositorio com uma migration ja na `main` e a branch do PR aberta a partir dela. */
function repoComPr(t, mudar) {
  const repo = mkdtempSync(join(tmpdir(), "braid-migrations-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, "init", "-q", "-b", "main");
  escrever(repo, PUBLICADA, "CREATE TABLE a (id TEXT);\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  git(repo, "switch", "-q", "-c", "pr");
  mudar(repo);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "pr", "--allow-empty");
  return repo;
}

const checar = (repo, base = "main") => spawnSync(process.execPath, [SCRIPT, base], { cwd: repo, encoding: "utf8" });

test("criar uma migration passa", (t) => {
  const repo = repoComPr(t, (dir) => {
    escrever(dir, "packages/domain/migrations/0001_nova.sql", "CREATE TABLE b (id TEXT);\n");
    escrever(dir, "apps/auth/migrations/0000_inicial.sql", "CREATE TABLE c (id TEXT);\n");
  });
  const result = checar(repo);
  assert.equal(result.status, 0, result.stderr);
});

test("alterar uma migration publicada falha e diz qual", (t) => {
  const repo = repoComPr(t, (dir) => escrever(dir, PUBLICADA, "CREATE TABLE a (id TEXT, b TEXT);\n"));
  const result = checar(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /alterada: packages\/domain\/migrations\/0000_inicial\.sql/);
});

test("apagar uma migration publicada falha", (t) => {
  const repo = repoComPr(t, (dir) => rmSync(join(dir, PUBLICADA)));
  const result = checar(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /apagada ou renomeada: packages\/domain\/migrations\/0000_inicial\.sql/);
});

test("renomear uma migration publicada falha, mesmo com o conteudo igual", (t) => {
  const repo = repoComPr(t, (dir) => renameSync(join(dir, PUBLICADA), join(dir, "packages/domain/migrations/0000_outro_nome.sql")));
  assert.equal(checar(repo).status, 1);
});

test("o que a main mudou depois que a branch saiu nao conta contra o PR", (t) => {
  const repo = repoComPr(t, (dir) => escrever(dir, "README.md", "pr\n"));
  git(repo, "switch", "-q", "main");
  escrever(repo, "packages/domain/migrations/0001_da_main.sql", "CREATE TABLE d (id TEXT);\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "main andou");
  git(repo, "switch", "-q", "pr");
  const result = checar(repo);
  assert.equal(result.status, 0, result.stderr);
});

test("sem a base no clone a checagem falha, em vez de passar calada", (t) => {
  const repo = repoComPr(t, () => {});
  const result = checar(repo, "origin/main");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /historico inteiro/);
});
