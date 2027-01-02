import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_FEATURES } from "@repo/contracts";
import { isVaultKeyName } from "@repo/contracts/vault";
import { describe, expect, it } from "vitest";
import { readMcpConfigFile, resolveServer } from "./config";
import { loadPiMcp } from "./pi-mcp";

const FILE = resolve(__dirname, "../../../../config/mcp.json");
const specsOfFile = async () => readMcpConfigFile(FILE, (await loadPiMcp()).validateMcpServerConfig);
const raw = () => JSON.parse(readFileSync(FILE, "utf8")) as { mcpServers: Record<string, { url?: string; description?: string; command?: unknown; headers?: Record<string, string>; env?: unknown }> };

/** O servidor do app: o endereco e o token sao da execucao (capability `app`), nunca deste arquivo. */
const APP = "braid";

/**
 * O que um endereco versionado nao pode trazer (o repositorio e publico): usuario, senha, fragmento, consulta (so a lista de tools
 * do Exa passa) e um caminho com outra coisa alem de `mcp` e da versao, onde um token caberia.
 */
function credentialsIn(address: string): string[] {
  const url = new URL(address);
  const found: string[] = [];
  if (url.protocol !== "https:") found.push("protocolo");
  if (url.username || url.password) found.push("usuario ou senha");
  if (url.hash) found.push("fragmento");
  if ([...url.searchParams].some(([name, value]) => name !== "tools" || !/^[a-z_,]+$/.test(value))) found.push("consulta");
  if (!url.pathname.split("/").every((part) => /^(|mcp|v\d)$/.test(part))) found.push("caminho");
  return found;
}

describe("config/mcp.json", () => {
  it("declara os servidores da spec, e cada um que pede chave diz de qual servico do vault ela e", async () => {
    const specs = await specsOfFile();

    // Sem `playwright` nem tela: o navegador e a tela sao do computador da pessoa, no box (tickets 417 e 440), nunca do worker.
    expect([...specs.keys()].sort()).toEqual(["ai-memory", "context7", "exa", "firecrawl", "github"]);
    expect(Object.fromEntries([...specs.values()].map((spec) => [spec.name, spec.vaultKey]))).toEqual({
      "ai-memory": "ai-memory",
      context7: undefined,
      exa: "exa",
      firecrawl: "firecrawl",
      github: "github",
    });
    expect(specs.get("firecrawl")?.url).toBe("https://mcp.firecrawl.dev/v2/mcp");
    // O MCP do app nao e um servidor deste arquivo: o token da execucao chega a ele pelo auth, nunca por variavel (#470).
    expect(specs.has(APP)).toBe(false);
  });

  it("a chave de cada um tem o nome do servidor: e por ele que os comandos do chat sabem se esta ligado (ADR 0106)", async () => {
    for (const { name, vaultKey } of (await specsOfFile()).values()) expect(vaultKey, name).toBe(isVaultKeyName(name) ? name : undefined);
  });

  it("a ficha do agente mostra o nome e a descricao de cada um como estao aqui", () => {
    const shown = AGENT_FEATURES.filter((spec) => spec.group === "mcp").map(({ label, hint }) => [label, hint]);
    expect(shown).toEqual(Object.entries(raw().mcpServers).map(([name, { description }]) => [name, description]));
  });

  it("nenhum servidor e um processo do worker: todos sao remotos por HTTP (#486)", () => {
    for (const [name, entry] of Object.entries(raw().mcpServers)) {
      expect(entry.command, name).toBeUndefined();
      expect(entry.env, name).toBeUndefined();
      expect(typeof entry.url, name).toBe("string");
    }
  });

  it("nenhum segredo e nenhuma variavel de ambiente: os cabecalhos so trazem a chave do vault ou texto publico", () => {
    for (const [name, entry] of Object.entries(raw().mcpServers)) {
      for (const [header, value] of Object.entries(entry.headers ?? {})) {
        expect(value === "${VAULT_KEY}" || value === "Bearer ${VAULT_KEY}" || header === "X-MCP-Toolsets", `${name}.${header}`).toBe(true);
      }
      expect(entry.url, name).not.toContain("${");
    }
    expect(readFileSync(FILE, "utf8")).not.toMatch(/(sk-|ghp_|github_pat_|fc-|[A-Fa-f0-9]{32,})/);
  });

  it("os enderecos versionados nao trazem credencial, o do ai-memory inclusive", async () => {
    const specs = await specsOfFile();

    for (const spec of specs.values()) {
      expect(credentialsIn(spec.url), spec.name).toEqual([]);
    }
    // O do ai-memory e so o endereco da instalacao: nem consulta.
    expect(new URL(specs.get("ai-memory")!.url).search).toBe("");
  });

  it("a conferencia do endereco pega cada jeito de por uma credencial nele", () => {
    expect(credentialsIn("https://ana:s3nha@memoria.exemplo.test/mcp")).toEqual(["usuario ou senha"]);
    expect(credentialsIn("https://memoria.exemplo.test/mcp?token=abc")).toEqual(["consulta"]);
    expect(credentialsIn("https://memoria.exemplo.test/mcp#abc")).toEqual(["fragmento"]);
    expect(credentialsIn("https://memoria.exemplo.test/9f8e7d6c5b4a/mcp")).toEqual(["caminho"]);
    expect(credentialsIn("http://memoria.exemplo.test/mcp")).toEqual(["protocolo"]);
  });

  it("marca de leitura so os servidores que so leem: exa, context7, firecrawl e ai-memory; github fica sem marca", async () => {
    const readOnly = [...(await specsOfFile()).values()].filter((spec) => spec.readOnly).map((spec) => spec.name).sort();

    expect(readOnly).toEqual(["ai-memory", "context7", "exa", "firecrawl"]);
  });

  it("sem a chave da pessoa, os servidores com chave nao resolvem; o context7 resolve; com ela, a chave vai so no cabecalho", async () => {
    const specs = await specsOfFile();

    for (const name of ["exa", "github", "firecrawl", "ai-memory"]) expect(resolveServer(specs.get(name)!), name).toEqual({ ok: false });
    expect(resolveServer(specs.get("context7")!)).toMatchObject({ ok: true });
    for (const name of ["exa", "github", "firecrawl", "ai-memory"]) {
      const result = resolveServer(specs.get(name)!, "chave-de-teste");
      expect(result.ok && result.server.url, name).toBe(specs.get(name)?.url);
      expect(result.ok && JSON.stringify(result.server.headers), name).toContain("chave-de-teste");
    }
  });
});
