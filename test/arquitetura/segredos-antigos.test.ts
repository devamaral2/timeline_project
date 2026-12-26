import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * O ticket #470 (spec #431, 9/9) tira os segredos combinados a mao: so o que o auth assina e a regra de rede servem de
 * credencial entre os servicos. Este teste segura o que saiu dos apps, pacotes, manifestos, escopos de segredos e scripts de
 * worktree. A documentacao conta a historia e os testes antigos ainda podem mandar o cabecalho antigo.
 */
const repositorio = resolve(__dirname, "../..");

/** Os nomes e o modulo que sairam. `MCP_TOKEN` e `BRAID_MCP_TOKEN` nao casam com `GITHUB_MCP_TOKEN` (outro servico, #487). */
const REMOVIDOS = [
  "AUTH_INTERNAL_SERVICE_KEY",
  "MCP_TOKEN",
  "AGENT_RUN_TOKEN_SECRET",
  "AGENT_RUN_TOKEN_TTL_MS",
  "AGENT_BOX_MASTER_SECRET",
  "AGENT_BOX_TOKEN_SECRET",
  "BOX_CONTROLLER_TOKEN",
  "BRAID_MCP_TOKEN",
  "BRAID_MCP_URL",
];

const AREAS = ["apps/", "packages/", "ops/production/", "scripts/onepassword/", "scripts/worktree/", "scripts/secrets/", "scripts/bench/", "test/supervisor/"];
const RAIZES = [".env.example", "turbo.json"];

/** Testes, helpers de teste, documentacao e artefatos nao entram: o teste e sobre o que o produto le. */
const foraDoEscopo = (arquivo: string): boolean =>
  arquivo === "test/arquitetura/segredos-antigos.test.ts" ||
  arquivo.endsWith(".md") ||
  /\.(test|spec|d)\.[cm]?[jt]sx?$/.test(arquivo) ||
  /\.test\.mjs$/.test(arquivo) ||
  /(^|\/)(testing|test)\//.test(arquivo) ||
  /(^|\/)(dist|node_modules|coverage|\.turbo)\//.test(arquivo) ||
  arquivo.startsWith("docs/");

const rastreados = (): string[] =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: repositorio, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\0")
    .filter((arquivo) => arquivo !== "" && existsSync(resolve(repositorio, arquivo)))
    .filter((arquivo) => RAIZES.includes(arquivo) || AREAS.some((area) => arquivo.startsWith(area)))
    .filter((arquivo) => !foraDoEscopo(arquivo));

const conteudo = (arquivo: string): string => readFileSync(resolve(repositorio, arquivo), "utf8");

describe("os segredos antigos sairam do produto (#470)", () => {
  it("nenhum app, pacote, manifesto, escopo de segredos ou script de worktree le ou cita os nomes removidos", () => {
    const achados: string[] = [];
    for (const arquivo of rastreados()) {
      const texto = conteudo(arquivo);
      for (const nome of REMOVIDOS) {
        if (new RegExp(`\\b${nome}\\b`).test(texto)) achados.push(`${arquivo}: ${nome}`);
      }
      if (/@repo\/runtime\/run-token\b/.test(texto)) achados.push(`${arquivo}: @repo/runtime/run-token`);
    }
    expect(achados).toEqual([]);
  });

  it("o modulo do token HMAC antigo nao existe mais, e so o token que o auth assina ficou", () => {
    expect(existsSync(resolve(repositorio, "packages/runtime/src/run-token.ts"))).toBe(false);
    const pkg = JSON.parse(conteudo("packages/runtime/package.json")) as { exports: Record<string, unknown> };
    expect(pkg.exports).not.toHaveProperty("./run-token");
    expect(pkg.exports).toHaveProperty("./auth-run-token");
  });

  it("o MCP nao le o dono nem segredo nenhum: a identidade dele vem do token da execucao, e a do dono da maquina, da chave de acesso", () => {
    for (const arquivo of ["apps/mcp/src/config.ts", "apps/mcp/src/server.ts", "apps/mcp/src/api-client.ts"]) {
      expect(conteudo(arquivo), arquivo).not.toMatch(/OWNER_USER_ID|BRAID_OWNER_ACCESS_KEY/);
    }
  });

  it("os escopos de segredos e os manifestos nao carregam os segredos removidos", () => {
    const loader = conteudo("scripts/onepassword/loader.mjs");
    const environments = conteudo("scripts/onepassword/environments.mjs");
    for (const nome of REMOVIDOS) {
      expect(loader, `loader: ${nome}`).not.toMatch(new RegExp(`\\b${nome}\\b`));
      expect(environments, `environments: ${nome}`).not.toMatch(new RegExp(`\\b${nome}\\b`));
    }
    expect(loader).not.toMatch(/"mcp-runtime"|"box-controller-runtime"/);
    expect(conteudo("ops/production/apps.template.yaml")).not.toMatch(/name: (AUTH_INTERNAL_SERVICE_KEY|MCP_TOKEN|AGENT_RUN_TOKEN_SECRET|AGENT_BOX_MASTER_SECRET|BRAID_MCP_URL)/);
    expect(conteudo("ops/production/box-controller.yaml")).not.toMatch(/name: (AGENT_BOX_MASTER_SECRET|BOX_CONTROLLER_TOKEN)/);
    expect(conteudo("apps/worker/config/mcp.json")).not.toMatch(/BRAID_MCP/);
  });

  it("a regra pega o nome removido e deixa passar o externo de nome parecido", () => {
    expect(/\bMCP_TOKEN\b/.test("MCP_TOKEN")).toBe(true);
    expect(/\bMCP_TOKEN\b/.test("GITHUB_MCP_TOKEN")).toBe(false);
    expect(/\bAGENT_RUN_TOKEN_SECRET\b/.test("AGENT_RUN_TOKEN_SECRET")).toBe(true);
  });
});
