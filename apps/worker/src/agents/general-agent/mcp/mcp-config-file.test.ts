import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readMcpConfigFile, resolveServer } from "./config";
import { loadPiMcp } from "./pi-mcp";

const FILE = resolve(__dirname, "../../../../config/mcp.json");

describe("config/mcp.json", () => {
  it("declara os servidores da spec e nenhum segredo: so ${VAR} ou texto publico", async () => {
    const specs = readMcpConfigFile(FILE, (await loadPiMcp()).validateMcpServerConfig);

    // Sem `playwright`: o navegador sem tela roda no box (ticket 417), e os das telas (`*-browser`) nos containers de computer use,
    // nunca no worker.
    expect([...specs.keys()].sort()).toEqual([
      "ai-memory",
      "braid",
      "context7",
      "desktop",
      "desktop-browser",
      "desktop-shell",
      "exa",
      "firecrawl",
      "github",
      "webtop",
      "webtop-browser",
      "webtop-shell",
    ]);
    expect(specs.get("firecrawl")?.kind).toBe("stdio");
    expect(specs.get("exa")?.kind).toBe("http");
    expect(specs.get("braid")).toMatchObject({ prefixTools: false });

    const raw = JSON.parse(readFileSync(FILE, "utf8")) as { mcpServers: Record<string, { headers?: Record<string, string>; env?: Record<string, string> }> };
    for (const [name, entry] of Object.entries(raw.mcpServers)) {
      for (const [key, value] of Object.entries({ ...entry.headers, ...entry.env })) {
        // Um valor de cabecalho ou de ambiente e uma referencia ao ambiente (com ou sem prefixo, como "Bearer ${X}") ou publico.
        const secretLike = value.replace(/\$\{[^}]*\}/g, "").trim();
        expect(secretLike.length === 0 || /^(Bearer|https?:\/\/\S+|[a-z_,-]+)$/.test(secretLike) || key === "X-MCP-Toolsets", `${name}.${key}`).toBe(true);
      }
    }
    expect(readFileSync(FILE, "utf8")).not.toMatch(/(sk-|ghp_|github_pat_|fc-|[A-Fa-f0-9]{32,})/);
  });

  it("marca de leitura so os servidores que so leem: exa, context7, firecrawl e ai-memory; github e braid ficam sem marca", async () => {
    const specs = readMcpConfigFile(FILE, (await loadPiMcp()).validateMcpServerConfig);

    const readOnly = [...specs.values()].filter((spec) => spec.readOnly).map((spec) => spec.name).sort();

    expect(readOnly).toEqual(["ai-memory", "context7", "exa", "firecrawl"]);
  });

  it("sem nenhuma variavel no ambiente, os servidores com chave ficam indisponiveis e os sem chave resolvem", async () => {
    const specs = readMcpConfigFile(FILE, (await loadPiMcp()).validateMcpServerConfig);

    const missing = (name: string) => resolveServer(specs.get(name)!, {});
    expect(missing("exa")).toEqual({ ok: false, missing: ["EXA_API_KEY"] });
    expect(missing("github")).toEqual({ ok: false, missing: ["GITHUB_MCP_TOKEN"] });
    expect(missing("firecrawl")).toEqual({ ok: false, missing: ["FIRECRAWL_API_KEY"] });
    expect(missing("ai-memory")).toEqual({ ok: false, missing: ["AI_MEMORY_URL"] });
    expect(missing("braid")).toMatchObject({ ok: false, missing: expect.arrayContaining(["BRAID_MCP_URL", "BRAID_MCP_TOKEN"]) });
    // As telas de computer use so existem onde o container foi nomeado (testes locais); em producao ficam de fora.
    expect(missing("desktop")).toEqual({ ok: false, missing: ["COMPUTER_USE_DESKTOP_CONTAINER"] });
    expect(missing("desktop-browser")).toEqual({ ok: false, missing: ["COMPUTER_USE_DESKTOP_CONTAINER"] });
    expect(missing("webtop")).toEqual({ ok: false, missing: ["COMPUTER_USE_WEBTOP_CONTAINER"] });
    expect(missing("webtop-browser")).toEqual({ ok: false, missing: ["COMPUTER_USE_WEBTOP_CONTAINER"] });
    expect(missing("desktop-shell")).toEqual({ ok: false, missing: ["COMPUTER_USE_DESKTOP_CONTAINER"] });
    expect(missing("webtop-shell")).toEqual({ ok: false, missing: ["COMPUTER_USE_WEBTOP_CONTAINER"] });
    expect(missing("context7")).toMatchObject({ ok: true });
  });
});
