// Regras de dependencia que valem antes do merge (#553): a versao recem-publicada espera antes de entrar e toda
// excecao da auditoria e comentada e tem data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workspace = readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf8");

/** As linhas do bloco de uma chave de topo do YAML (sem a linha da chave). */
function bloco(chave) {
  const linhas = workspace.split("\n");
  const inicio = linhas.findIndex((linha) => linha === `${chave}:`);
  if (inicio === -1) return [];
  const fim = linhas.findIndex((linha, i) => i > inicio && /^\S/.test(linha));
  return linhas.slice(inicio + 1, fim === -1 ? undefined : fim);
}

test("a idade minima de versao e explicita e de pelo menos 7 dias", () => {
  const minutos = Number(workspace.match(/^minimumReleaseAge:\s*(\d+)\s*$/m)?.[1]);
  assert.ok(minutos >= 7 * 24 * 60, `minimumReleaseAge ausente ou curta: ${minutos}`);
  assert.doesNotMatch(workspace, /^minimumReleaseAgeStrict:\s*false/m);
});

test("a auditoria reprova a partir de falha alta", () => {
  assert.match(bloco("audit").join("\n"), /^ {2}level: high$/m);
});

test("toda excecao da auditoria tem, logo acima, um comentario com a data e o motivo", () => {
  const linhas = bloco("audit");
  const excecoes = linhas.map((linha, i) => ({ linha, i })).filter(({ linha }) => /^\s*- /.test(linha));
  assert.ok(excecoes.length > 0 || !linhas.some((linha) => linha.includes("ignore:")), "ignore vazio deve sair do arquivo");
  for (const { linha, i } of excecoes) {
    assert.match(linha, /^ {4}- GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/, `excecao que nao e um GHSA: ${linha.trim()}`);
    assert.match(linhas[i - 1] ?? "", /^ {4}# \d{4}-\d{2}-\d{2}: \S.{20,}$/, `${linha.trim()}: sem comentario com data e motivo`);
  }
});
