import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A API nao le as variaveis do uso gratis (ADR 0071): o modelo e o limite chegam pelo `agents.db`, onde o worker os grava a cada
 * subida. Cada variavel e de um servico so; estas sao do worker. Este teste falha se o codigo da API (fora dos testes) voltar a
 * le-las ou a usar o leitor de ambiente delas.
 */
const repositorio = resolve(__dirname, "../..");

const DO_WORKER = ["FREE_MODEL", "FREE_REQUEST_LIMIT", "FREE_VISION_MODEL", "FREE_MODEL_API_KEY", "VAULT_PRIVATE_KEY"];
const LEITOR_DE_AMBIENTE = ["freeUsageSettings"];

const foraDoEscopo = (arquivo: string): boolean =>
  /\.(test|spec|d)\.[cm]?[jt]sx?$/.test(arquivo) || /(^|\/)(testing|test)\//.test(arquivo) || /(^|\/)(dist|node_modules|coverage|\.turbo)\//.test(arquivo);

const arquivosDaApi = (): string[] =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "apps/api"], { cwd: repositorio, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\0")
    .filter((arquivo) => arquivo !== "" && existsSync(resolve(repositorio, arquivo)))
    .filter((arquivo) => /\.(ts|mjs|cjs|js|json)$/.test(arquivo) && !foraDoEscopo(arquivo));

describe("a API nao le as variaveis do worker (ADR 0071)", () => {
  it("nenhum arquivo de apps/api cita uma variavel do worker nem o leitor de ambiente do uso gratis", () => {
    const achados: string[] = [];
    for (const arquivo of arquivosDaApi()) {
      const texto = readFileSync(resolve(repositorio, arquivo), "utf8");
      for (const nome of [...DO_WORKER, ...LEITOR_DE_AMBIENTE]) {
        if (new RegExp(`\\b${nome}\\b`).test(texto)) achados.push(`${arquivo}: ${nome}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it("o que a API le do uso gratis vem do agents.db", () => {
    const raiz = readFileSync(resolve(repositorio, "apps/api/src/server/composition-root.ts"), "utf8");
    expect(raiz).toMatch(/offers\.read\(\)/);
  });
});
