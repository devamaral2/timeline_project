import { describe, expect, test, vi } from "vitest";
import { WebSearchUnavailableError } from "../../api-core/agents/web/web-search";
import { TavilyWebSearch } from "./tavily-web-search";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("TavilyWebSearch", () => {
  test("busca: manda a chave no cabecalho e traduz titulo, endereco e trecho", async () => {
    const request = vi.fn(async () => json({ results: [{ title: "Coxinha", url: "https://a.example.com/c", content: "330 kcal", score: 0.9 }] }));
    const web = new TavilyWebSearch("chave-de-teste", request as unknown as typeof fetch);

    expect(await web.search({ query: "calorias coxinha", maxResults: 3 })).toEqual([
      { title: "Coxinha", url: "https://a.example.com/c", snippet: "330 kcal" },
    ]);
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.tavily.com/search");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer chave-de-teste");
    expect(JSON.parse(init.body as string)).toMatchObject({ query: "calorias coxinha", max_results: 3 });
  });

  test("pagina: pede markdown e devolve o texto da pagina", async () => {
    const request = vi.fn(async () => json({ results: [{ url: "https://a.example.com/c", raw_content: "# Coxinha" }], failed_results: [] }));
    const web = new TavilyWebSearch("k", request as unknown as typeof fetch);

    expect(await web.fetchPage({ url: "https://a.example.com/c" })).toEqual({ url: "https://a.example.com/c", markdown: "# Coxinha" });
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.tavily.com/extract");
    expect(JSON.parse(init.body as string)).toMatchObject({ urls: ["https://a.example.com/c"], format: "markdown" });
  });

  test("pagina que o provedor nao conseguiu ler vira erro com o motivo", async () => {
    const web = new TavilyWebSearch("k", (async () => json({ results: [], failed_results: [{ url: "https://a.example.com/c", error: "timeout" }] })) as unknown as typeof fetch);
    await expect(web.fetchPage({ url: "https://a.example.com/c" })).rejects.toThrow("timeout");
  });

  test("sem chave a busca e indisponivel e nada sai da maquina", async () => {
    const request = vi.fn();
    const web = new TavilyWebSearch(undefined, request as unknown as typeof fetch);
    await expect(web.search({ query: "x", maxResults: 1 })).rejects.toBeInstanceOf(WebSearchUnavailableError);
    await expect(web.fetchPage({ url: "https://a.example.com" })).rejects.toBeInstanceOf(WebSearchUnavailableError);
    expect(request).not.toHaveBeenCalled();
  });

  test("resposta com erro HTTP falha sem expor a chave", async () => {
    const web = new TavilyWebSearch("chave-secreta", (async () => json({ detail: "x" }, 401)) as unknown as typeof fetch);
    await expect(web.search({ query: "x", maxResults: 1 })).rejects.toThrow("HTTP 401");
    await expect(web.search({ query: "x", maxResults: 1 })).rejects.not.toThrow("chave-secreta");
  });
});
