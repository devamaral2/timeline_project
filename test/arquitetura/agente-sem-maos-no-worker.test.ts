import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { codigoDe } from "./fronteiras";

/**
 * O agente roda no worker, mas as maos dele ficam no box do usuario (ADR 0050, ADR 0057): no worker o agente geral nao tem shell
 * nem escrita em disco. Shell, arquivos e navegador sao chamadas ao box por HTTP. O que o codigo do agente geral faz com o disco do
 * worker e ler os proprios papeis, skills e a config dos MCPs. Este teste segura isso: nenhum `child_process` e, do `fs`, so leitura.
 * O worker tambem nao inicia servidor MCP como processo (#486): os de `config/mcp.json` sao remotos, por HTTP.
 */
const repositorio = resolve(__dirname, "../..");
const AREA = "apps/worker/src/agents/general-agent";
const LEITURA = new Set(["existsSync", "lstatSync", "readdirSync", "readFileSync", "realpathSync", "statSync", "readFile", "readdir", "lstat", "stat", "realpath", "access", "constants"]);

const producao = codigoDe(repositorio, AREA).filter((arquivo) => !/\.(test|spec)\.ts$/.test(arquivo) && !/\/testing(\/|\.ts$)/.test(arquivo));

/** Os nomes importados de `modulo` num arquivo (`import { a, b as c } from "modulo"`), e se ha import do modulo inteiro. */
function importsDe(texto: string, modulos: readonly string[]): { nomes: string[]; inteiro: boolean } {
  const nomes: string[] = [];
  let inteiro = false;
  for (const modulo of modulos) {
    const escapado = modulo.replace(/[/]/g, "\\/");
    for (const match of texto.matchAll(new RegExp(`import\\s+(type\\s+)?([^;]*?)\\s+from\\s+["']${escapado}["']`, "g"))) {
      if (match[1]) continue;
      const clausula = match[2] ?? "";
      const chaves = clausula.match(/\{([^}]*)\}/)?.[1];
      if (chaves !== undefined) nomes.push(...chaves.split(",").map((parte) => parte.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0] ?? "").filter(Boolean));
      if (clausula.replace(/\{[^}]*\}/, "").replace(/,/g, "").trim() !== "") inteiro = true;
    }
    if (new RegExp(`require\\(\\s*["']${escapado}["']\\s*\\)|import\\(\\s*["']${escapado}["']\\s*\\)`).test(texto)) inteiro = true;
  }
  return { nomes, inteiro };
}

describe("o agente geral no worker nao tem maos (ADR 0057)", () => {
  it("le o codigo que existe", () => {
    expect(producao.length).toBeGreaterThan(10);
  });

  it("nenhum arquivo do agente geral importa child_process: shell e do box", () => {
    const com = producao.filter((arquivo) => {
      const { nomes, inteiro } = importsDe(readFileSync(resolve(repositorio, arquivo), "utf8"), ["node:child_process", "child_process"]);
      return inteiro || nomes.length > 0;
    });
    expect(com).toEqual([]);
  });

  it("nenhum arquivo do worker usa o transporte stdio do pi, que abriria um processo por dentro da biblioteca", () => {
    const worker = codigoDe(repositorio, "apps/worker/src").filter((arquivo) => !/\.(test|spec)\.ts$/.test(arquivo));
    expect(worker.length).toBeGreaterThan(producao.length);
    expect(worker.filter((arquivo) => /\bStdioTransport\b/.test(readFileSync(resolve(repositorio, arquivo), "utf8")))).toEqual([]);
  });

  it("nenhum servidor de config/mcp.json e um processo do worker", () => {
    const { mcpServers } = JSON.parse(readFileSync(resolve(repositorio, "apps/worker/config/mcp.json"), "utf8")) as { mcpServers: Record<string, { command?: unknown }> };
    expect(Object.keys(mcpServers).length).toBeGreaterThan(0);
    expect(Object.entries(mcpServers).filter(([, entry]) => entry.command !== undefined).map(([name]) => name)).toEqual([]);
  });

  it("do fs, so leitura (os papeis, as skills e a config dos MCPs): nada que grave, apague ou mova", () => {
    const violacoes = producao.flatMap((arquivo) => {
      const { nomes, inteiro } = importsDe(readFileSync(resolve(repositorio, arquivo), "utf8"), ["node:fs", "node:fs/promises", "fs", "fs/promises"]);
      return [...(inteiro ? [`${arquivo}: import do modulo inteiro`] : []), ...nomes.filter((nome) => !LEITURA.has(nome)).map((nome) => `${arquivo}: ${nome}`)];
    });
    expect(violacoes).toEqual([]);
  });

  it("a regra pega o que deve pegar", () => {
    expect(importsDe(`import { writeFile, readFile } from "node:fs/promises";`, ["node:fs/promises"]).nomes).toEqual(["writeFile", "readFile"]);
    expect(importsDe(`import * as fs from "node:fs";`, ["node:fs"]).inteiro).toBe(true);
    expect(importsDe(`import fs from "fs";`, ["fs"]).inteiro).toBe(true);
    expect(importsDe(`const { spawn } = require("node:child_process");`, ["node:child_process"]).inteiro).toBe(true);
    expect(importsDe(`import type { Stats } from "node:fs";`, ["node:fs"])).toEqual({ nomes: [], inteiro: false });
  });
});
