// Licenca nao aceita reprova o PR (#553), inclusive a de dependencia de desenvolvimento.
//
// Uso: pnpm licenses list --json | node scripts/ci/licenses.mjs
import { readFileSync } from "node:fs";

/** Permissivas: entram sem pergunta. */
const ACEITAS = new Set(["MIT", "MIT-0", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Unlicense", "CC0-1.0", "BlueOak-1.0.0"]);

/** Excecao e de um pacote E de uma licenca, com motivo e data. Se o pacote trocar de licenca, volta a reprovar. */
const EXCECOES = [
  { pacote: /^@novnc\/novnc$/, licenca: "MPL-2.0", data: "2026-12-23", motivo: "copyleft por arquivo; usado sem modificacao no visor da tela do computador" },
  { pacote: /^lightningcss(-.+)?$/, licenca: "MPL-2.0", data: "2026-12-23", motivo: "copyleft por arquivo; roda so na compilacao do CSS, sem modificacao" },
  { pacote: /^@img\/sharp-libvips-.+$/, licenca: "LGPL-3.0-or-later", data: "2026-12-23", motivo: "libvips do sharp (Next), biblioteca dinamica usada sem modificacao" },
  { pacote: /^caniuse-lite$/, licenca: "CC-BY-4.0", data: "2026-12-23", motivo: "tabela de suporte dos navegadores, usada so na compilacao; a atribuicao e o proprio pacote" },
  { pacote: /^@anthropic-ai\/claude-agent-sdk$/, licenca: "Unknown", data: "2026-12-23", motivo: "SDK proprietario da Anthropic, sob os termos comerciais dela; escolha da ADR 0037" },
];

/** Avalia uma expressao SPDX com OR, AND e parenteses. Qualquer outra coisa nao e aceita. */
function aceita(expressao) {
  const fichas = expressao.match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const ou = () => {
    let vale = e();
    while (fichas[i] === "OR") {
      i += 1;
      vale = e() || vale;
    }
    return vale;
  };
  const e = () => {
    let vale = termo();
    while (fichas[i] === "AND") {
      i += 1;
      vale = termo() && vale;
    }
    return vale;
  };
  const termo = () => {
    const ficha = fichas[i];
    i += 1;
    if (ficha !== "(") return ACEITAS.has(ficha);
    const vale = ou();
    if (fichas[i] !== ")") return false;
    i += 1;
    return vale;
  };
  const vale = ou();
  return vale && i === fichas.length;
}

const porLicenca = JSON.parse(readFileSync(0, "utf8"));
const pacotes = Object.entries(porLicenca).flatMap(([licenca, lista]) => lista.map((pacote) => ({ ...pacote, licenca })));
if (pacotes.length === 0) {
  console.error("licencas: nenhum pacote na entrada. Rode depois do `pnpm install`.");
  process.exit(2);
}

const recusados = pacotes.filter(
  ({ name, licenca }) => !aceita(licenca) && !EXCECOES.some((excecao) => excecao.licenca === licenca && excecao.pacote.test(name)),
);
if (recusados.length > 0) {
  const linhas = recusados.map(({ name, versions, licenca }) => `${name}@${(versions ?? []).join(", ")}: ${licenca}`);
  console.error(`licencas: ${recusados.length} pacote(s) com licenca fora da lista (scripts/ci/licenses.mjs):\n${linhas.join("\n")}`);
  process.exit(1);
}
console.log(`licencas: ${pacotes.length} pacote(s) aceitos.`);
