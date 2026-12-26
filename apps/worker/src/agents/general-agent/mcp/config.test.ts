import { describe, expect, it } from "vitest";
import { parseMcpConfig, resolveServer } from "./config";
import { loadPiMcp } from "./pi-mcp";

const parse = async (servers: Record<string, unknown>) => parseMcpConfig({ mcpServers: servers }, (await loadPiMcp()).validateMcpServerConfig);

describe("a configuracao dos servidores MCP", () => {
  it("troca ${VAULT_KEY} pela chave da pessoa nos cabecalhos", async () => {
    const specs = await parse({
      github: { url: "https://mcp.example/mcp", vaultKey: "github", headers: { Authorization: "Bearer ${VAULT_KEY}", "x-fixo": "um" } },
    });

    expect(resolveServer(specs.get("github")!, "k-1")).toEqual({
      ok: true,
      server: { url: "https://mcp.example/mcp", headers: { Authorization: "Bearer k-1", "x-fixo": "um" } },
    });
    expect(resolveServer(specs.get("github")!)).toEqual({ ok: false });
    expect(resolveServer(specs.get("github")!, "")).toEqual({ ok: false });
  });

  it("nenhuma outra variavel e trocada: o ambiente da instalacao nunca entra num endereco ou num cabecalho", async () => {
    process.env.EXA_API_KEY = "chave-da-instalacao";
    const specs = await parse({
      antigo: { url: "https://mcp.example/mcp", headers: { "x-api-key": "${EXA_API_KEY}" } },
      vault: { url: "https://mcp.example/mcp", vaultKey: "exa", headers: { "x-api-key": "${VAULT_KEY}", "x-other": "${EXA_API_KEY}" } },
      url: { url: "${AI_MEMORY_URL}" },
    });
    delete process.env.EXA_API_KEY;

    expect(resolveServer(specs.get("antigo")!)).toEqual({ ok: false });
    expect(resolveServer(specs.get("vault")!, "da-pessoa")).toEqual({ ok: false });
    expect(resolveServer(specs.get("url")!)).toEqual({ ok: false });
  });

  it("um servidor que seria um processo do worker derruba a leitura, mesmo desligado", async () => {
    await expect(parse({ shell: { command: "npx", args: ["-y", "pkg"] } })).rejects.toThrow(/shell.*HTTP/);
    await expect(parse({ off: { command: "npx", enabled: false } })).rejects.toThrow(/off.*HTTP/);
  });

  it("um servico que o vault nao conhece, um endereco com variavel ou um cabecalho sem a chave derrubam a leitura", async () => {
    const entry = { url: "https://mcp.example/mcp", headers: { "x-api-key": "${VAULT_KEY}" } };

    await expect(parse({ a: { ...entry, vaultKey: "xpto" } })).rejects.toThrow(/a.*vaultKey/);
    await expect(parse({ b: { url: "${ONDE}", vaultKey: "exa", headers: entry.headers } })).rejects.toThrow(/b.*vaultKey/);
    await expect(parse({ c: { url: entry.url, vaultKey: "exa" } })).rejects.toThrow(/c.*VAULT_KEY/);
  });

  it("um endereco com usuario ou senha derruba a leitura, sem repetir o valor", async () => {
    const reading = parse({ d: { url: "https://ana:s3nha-no-endereco@mcp.example/mcp" } });

    await expect(reading).rejects.toThrow(/d/);
    await expect(reading).rejects.not.toThrow(/s3nha-no-endereco/);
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
