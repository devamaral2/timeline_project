import { describe, expect, it } from "vitest";
import { parseMcpConfig, resolveServer } from "./config";
import { loadPiMcp } from "./pi-mcp";

const parse = async (servers: Record<string, unknown>) => parseMcpConfig({ mcpServers: servers }, (await loadPiMcp()).validateMcpServerConfig);

describe("a configuracao dos servidores MCP", () => {
  it("troca ${VAR} do ambiente na URL, nos cabecalhos, nos argumentos e no ambiente do processo", async () => {
    const specs = await parse({
      exa: { url: "https://mcp.example/${EXA_PATH}", headers: { "x-api-key": "${EXA_API_KEY}" } },
      shell: { command: "npx", args: ["-y", "pkg@${PKG_TAG}"], env: { TOKEN: "${SHELL_TOKEN}" } },
    });

    const env = { EXA_PATH: "mcp", EXA_API_KEY: "k-1", PKG_TAG: "1.2.3", SHELL_TOKEN: "t-1" };

    expect(resolveServer(specs.get("exa")!, env)).toEqual({
      ok: true,
      server: { kind: "http", url: "https://mcp.example/mcp", headers: { "x-api-key": "k-1" } },
    });
    expect(resolveServer(specs.get("shell")!, env)).toEqual({
      ok: true,
      server: { kind: "stdio", command: "npx", args: ["-y", "pkg@1.2.3"], env: { TOKEN: "t-1" } },
    });
  });

  it("variavel ausente ou vazia deixa o servidor indisponivel e diz o nome dela, nunca o valor das outras", async () => {
    const specs = await parse({
      exa: { url: "https://mcp.example/mcp", headers: { "x-api-key": "${EXA_API_KEY}", "x-other": "${OTHER}" } },
    });

    const result = resolveServer(specs.get("exa")!, { EXA_API_KEY: "", OTHER: "segredo-que-nao-vaza" });

    expect(result).toEqual({ ok: false, missing: ["EXA_API_KEY"] });
  });

  it("${VAR:-padrao} usa o padrao quando a variavel falta", async () => {
    const specs = await parse({ fc: { command: "npx", env: { URL: "${FIRECRAWL_API_URL:-https://api.firecrawl.dev}" } } });

    expect(resolveServer(specs.get("fc")!, {})).toMatchObject({ ok: true, server: { env: { URL: "https://api.firecrawl.dev" } } });
    expect(resolveServer(specs.get("fc")!, { FIRECRAWL_API_URL: "http://127.0.0.1:3102" })).toMatchObject({
      ok: true,
      server: { env: { URL: "http://127.0.0.1:3102" } },
    });
  });

  it("guarda a descricao, o prefixo das tools e o limite de tempo de cada chamada", async () => {
    const specs = await parse({
      braid: { url: "https://x/mcp", description: "As tools do app.", prefixTools: false, timeout: 90 },
      ctx: { url: "https://y/mcp" },
    });

    expect(specs.get("braid")).toMatchObject({ name: "braid", description: "As tools do app.", prefixTools: false, timeoutMs: 90_000 });
    expect(specs.get("ctx")).toMatchObject({ prefixTools: true, description: "" });
  });

  it("uma entrada invalida derruba a leitura, com o nome do servidor", async () => {
    await expect(parse({ ruim: { transport: "x" } })).rejects.toThrow(/ruim/);
  });

  it("servidor com enabled=false fica fora", async () => {
    const specs = await parse({ off: { url: "https://x/mcp", enabled: false }, on: { url: "https://y/mcp" } });

    expect([...specs.keys()]).toEqual(["on"]);
  });
});
