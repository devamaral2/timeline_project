// Os pares de acesso que os hooks de worktree tiram do arquivo da sessao grafica (#457): o antigo e um por servico.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const lib = join(dirname(fileURLToPath(import.meta.url)), "hook-lib.sh");

/** Roda `load_hook_environment` num ambiente vazio e devolve o que ficou exportado para os filhos. */
function load(fileLines, environment = {}) {
  const folder = mkdtempSync(join(tmpdir(), "hook-env-"));
  try {
    const file = join(folder, "secrets");
    writeFileSync(file, `${fileLines.join("\n")}\n`);
    const run = spawnSync("bash", ["-c", `set -euo pipefail; source "${lib}"; load_hook_environment; env`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: folder, BRAID_OP_ENV_FILE: file, ...environment },
    });
    const exported = Object.fromEntries(
      run.stdout.split("\n").filter((line) => /OP_(SERVICE_ACCOUNT_TOKEN|ENVIRONMENT_ID)=/.test(line)).map((line) => line.split("=")),
    );
    return { status: run.status, exported, stderr: run.stderr, stdout: run.stdout };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test("so o par antigo no arquivo continua bastando", () => {
  const { status, exported } = load(["OP_SERVICE_ACCOUNT_TOKEN=a", "OP_ENVIRONMENT_ID=b"]);
  assert.equal(status, 0);
  assert.deepEqual(exported, { OP_SERVICE_ACCOUNT_TOKEN: "a", OP_ENVIRONMENT_ID: "b" });
});

test("os pares por servico do arquivo vao junto, com qualquer prefixo, e nada mais", () => {
  const { status, exported, stdout, stderr } = load([
    "export OP_SERVICE_ACCOUNT_TOKEN=a", "OP_ENVIRONMENT_ID=b",
    "export AUTH_OP_SERVICE_ACCOUNT_TOKEN=c", "AUTH_OP_ENVIRONMENT_ID=d",
    "WORKER_OP_SERVICE_ACCOUNT_TOKEN=e", "WORKER_OP_ENVIRONMENT_ID=f",
    "PIPELINE_OP_SERVICE_ACCOUNT_TOKEN=g", "PIPELINE_OP_ENVIRONMENT_ID=h",
    "OUTRO_SEGREDO=nao-sai",
  ]);
  assert.equal(status, 0, stderr);
  assert.equal(Object.keys(exported).length, 8);
  assert.equal(exported.AUTH_OP_ENVIRONMENT_ID, "d");
  assert.doesNotMatch(stdout, /nao-sai/);
});

test("so os pares novos tambem bastam: o carregador diz depois o que ainda falta", () => {
  const { status, exported } = load(["AUTH_OP_SERVICE_ACCOUNT_TOKEN=c", "AUTH_OP_ENVIRONMENT_ID=d"]);
  assert.equal(status, 0);
  assert.deepEqual(exported, { AUTH_OP_SERVICE_ACCOUNT_TOKEN: "c", AUTH_OP_ENVIRONMENT_ID: "d" });
});

test("o que ja esta no ambiente vence o arquivo", () => {
  const { exported } = load(["OP_SERVICE_ACCOUNT_TOKEN=a", "OP_ENVIRONMENT_ID=b"], { OP_ENVIRONMENT_ID: "do-ambiente" });
  assert.equal(exported.OP_ENVIRONMENT_ID, "do-ambiente");
});

test("sem nenhum par completo a preparacao para, dizendo os nomes e nenhum valor", () => {
  const { status, stderr } = load(["AUTH_OP_SERVICE_ACCOUNT_TOKEN=valor-secreto"]);
  assert.notEqual(status, 0);
  assert.match(stderr, /OP_SERVICE_ACCOUNT_TOKEN/);
  assert.match(stderr, /OP_ENVIRONMENT_ID/);
  assert.doesNotMatch(stderr, /valor-secreto/);
});
