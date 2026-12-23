// A checagem de licencas (#553), rodada como o CI a roda: a saida de `pnpm licenses list --json` entra pela entrada padrao.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "licenses.mjs");

/** O formato do pnpm: licenca -> pacotes. */
function checar(porLicenca) {
  const entrada = Object.fromEntries(
    Object.entries(porLicenca).map(([licenca, nomes]) => [licenca, nomes.map((name) => ({ name, versions: ["1.0.0"], license: licenca }))]),
  );
  return spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify(entrada), encoding: "utf8" });
}

test("licencas permissivas passam", () => {
  const result = checar({ MIT: ["a"], "Apache-2.0": ["b"], ISC: ["c"], "BSD-3-Clause": ["d"], "0BSD": ["e"] });
  assert.equal(result.status, 0, result.stderr);
});

test("licenca fora da lista reprova e diz o pacote", () => {
  const result = checar({ MIT: ["a"], "GPL-3.0-only": ["copyleft-forte"] });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /copyleft-forte@1\.0\.0: GPL-3\.0-only/);
});

test("sem licenca declarada reprova", () => {
  assert.equal(checar({ Unknown: ["misterio"] }).status, 1);
});

test("numa expressao OR basta um lado aceito; numa AND os dois precisam ser", () => {
  assert.equal(checar({ "(MIT OR GPL-3.0-only)": ["a"], "MIT OR Apache-2.0": ["b"] }).status, 0);
  assert.equal(checar({ "MIT AND GPL-3.0-only": ["a"] }).status, 1);
  assert.equal(checar({ "(GPL-2.0-only OR AGPL-3.0-only) AND MIT": ["a"] }).status, 1);
});

test("expressao que nao se entende reprova", () => {
  assert.equal(checar({ "SEE LICENSE IN LICENSE.md": ["a"] }).status, 1);
});

test("a excecao e do pacote: a mesma licenca noutro pacote reprova", () => {
  assert.equal(checar({ "MPL-2.0": ["lightningcss"] }).status, 0);
  assert.equal(checar({ "MPL-2.0": ["outro-pacote"] }).status, 1);
});

test("a excecao vale so para a licenca escrita nela", () => {
  assert.equal(checar({ "GPL-3.0-only": ["lightningcss"] }).status, 1);
});

test("lista vazia reprova, em vez de passar calada", () => {
  assert.equal(checar({}).status, 2);
});
