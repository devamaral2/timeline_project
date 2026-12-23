import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * O app do computador abre o `claude` desta maquina, como o servidor: os dois passam ao filho a MESMA lista de variaveis de ambiente
 * (ADR 0037). O C++ nao importa o TypeScript, entao a copia e conferida aqui, nos dois sentidos, lendo os dois arquivos.
 */
const repositorio = resolve(__dirname, "../..");
const SERVIDOR = "packages/claude-code/src/claude-code-env.ts";
const DESKTOP = "apps/desktop/src/claudecode.cpp";

/** Os textos entre aspas do bloco que `inicio` abre e `fim` fecha, sem os comentarios de linha. */
function lista(arquivo: string, inicio: RegExp, fim: string): string[] {
  const texto = readFileSync(resolve(repositorio, arquivo), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const abre = inicio.exec(texto);
  expect(abre, `${arquivo}: nao achei ${inicio}`).not.toBeNull();
  const resto = texto.slice((abre?.index ?? 0) + (abre?.[0].length ?? 0));
  return [...resto.slice(0, resto.indexOf(fim)).matchAll(/"([^"]+)"/g)].map((item) => item[1] ?? "").sort();
}

describe("o ambiente do claude no app do computador (ADR 0037)", () => {
  it("passa os mesmos nomes que o servidor, nem um a mais", () => {
    const servidor = lista(SERVIDOR, /const ALLOWED = new Set\(\[/, "]");
    expect(servidor.length).toBeGreaterThan(20);
    expect(lista(DESKTOP, /kClaudeEnvNames\{/, "}")).toEqual(servidor);
  });

  it("passa as mesmas familias que o servidor", () => {
    const servidor = lista(SERVIDOR, /const ALLOWED_PREFIXES = \[/, "]");
    expect(servidor.length).toBeGreaterThan(0);
    expect(lista(DESKTOP, /kClaudeEnvPrefixes\{/, "}")).toEqual(servidor);
  });
});
