// O gitleaks.sh (#553) rodado com `curl`, `sha256sum` e um gitleaks falsos: de onde cada varredura e chamada, com o que, e
// o que o script devolve quando ela acha algo.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "gitleaks.sh");

/** Um repositorio de um commit e um PATH cujo `curl` entrega um tar com um gitleaks que anota cada chamada. */
function preparar(t) {
  const raiz = mkdtempSync(join(tmpdir(), "braid-gitleaks-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const [repo, bin, pacote, log] = [join(raiz, "repo"), join(raiz, "bin"), join(raiz, "pacote"), join(raiz, "chamadas.log")];
  for (const pasta of [repo, bin, pacote]) mkdirSync(pasta);
  writeFileSync(join(repo, ".gitleaks.toml"), "# config\n");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@exemplo.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "base");

  const executavel = (path, corpo) => {
    writeFileSync(path, `#!/usr/bin/env bash\n${corpo}\n`);
    chmodSync(path, 0o755);
  };
  executavel(join(pacote, "gitleaks"), `echo "pwd=$PWD config=$([ -f .gitleaks.toml ] && echo sim) args=$*" >>"${log}"\n[ "$1" != "\${FALHA:-}" ]`);
  execFileSync("tar", ["-czf", join(raiz, "gitleaks.tar.gz"), "-C", pacote, "gitleaks"]);
  executavel(join(bin, "curl"), `while [ "$1" != "-o" ]; do shift; done\ncp "${join(raiz, "gitleaks.tar.gz")}" "$2"`);
  executavel(join(bin, "sha256sum"), "cat >/dev/null");

  const rodar = (modo, env = {}) => {
    const result = spawnSync("bash", [SCRIPT, modo], { cwd: repo, encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, ...env } });
    return { status: result.status, stderr: result.stderr, chamadas: () => readFileSync(log, "utf8").trim().split("\n") };
  };
  return { repo, rodar };
}

test("no PR varre os commits que a branch acrescenta e a arvore, de dentro dela", (t) => {
  const { repo, rodar } = preparar(t);
  const result = rodar("pr");
  assert.equal(result.status, 0, result.stderr);
  const [commits, arvore] = result.chamadas();
  assert.match(commits, /args=git \. --redact .*--log-opts=origin\/main\.\.HEAD/);
  assert.ok(commits.startsWith(`pwd=${repo} `), commits);
  assert.match(arvore, /config=sim args=dir \. --redact /);
  assert.doesNotMatch(arvore, new RegExp(`^pwd=${repo} `));
});

test("um achado em qualquer das duas varreduras reprova, e a outra ainda roda", (t) => {
  for (const comando of ["git", "dir"]) {
    const { rodar } = preparar(t);
    const result = rodar("pr", { FALHA: comando });
    assert.equal(result.status, 1, comando);
    assert.equal(result.chamadas().length, 2, comando);
  }
});

test("o historico e lido inteiro, sem intervalo", (t) => {
  const { rodar } = preparar(t);
  const result = rodar("history");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.chamadas().length, 1);
  assert.match(result.chamadas()[0], /args=git \. --redact /);
  assert.doesNotMatch(result.chamadas()[0], /--log-opts/);
});

test("modo desconhecido nao passa calado", (t) => {
  assert.equal(preparar(t).rodar("tudo").status, 2);
});
