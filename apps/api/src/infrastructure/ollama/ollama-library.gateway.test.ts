import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { HttpOllamaLibraryGateway, parseOllamaManifest, parseOllamaSearch, parseOllamaTags } from "./ollama-library.gateway";

/** Pedacos das paginas de verdade do Ollama (dezembro de 2026). */
const page = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const SHA = "a3de".repeat(16);
const model = (patch: Record<string, unknown> = {}) => ({ mediaType: "application/vnd.ollama.image.model", digest: `sha256:${SHA}`, size: 5_225_376_192, ...patch });

describe("a pagina de busca", () => {
  it("vira modelos, os oficiais e os de alguem, com a descricao, os tamanhos e o que cada um faz", () => {
    const found = parseOllamaSearch(page("search.html.txt"));

    // O quarto da pagina so transforma texto em numeros: nao conversa, entao sai.
    expect(found.map((entry) => entry.name)).toEqual(["qwen3.5", "qwen4", "teex/amalia"]);
    expect(found[0]).toMatchObject({ sizes: ["0.8b", "2b", "4b", "9b", "27b", "35b", "122b"], capabilities: ["vision", "tools", "thinking"], downloads: 32_042_829 });
    expect(found[1]?.description).toBe("Qwen 4 is Alibaba's newest open model, is fast and efficient, built for long, multi-step work like coding, agents and everyday knowledge tasks.");
    expect(found[2]).toMatchObject({ downloads: 912 });
  });

  it("nenhum resultado e uma lista vazia, e uma pagina que mudou de forma nao passa por nenhum resultado", () => {
    expect(parseOllamaSearch('<div hidden data-result-count="0" data-has-more="false"></div>')).toEqual([]);
    for (const broken of ["<html>manutencao</html>", '<div data-result-count="3"></div><p>novo desenho</p>']) {
      expect(() => parseOllamaSearch(broken)).toThrow(expect.objectContaining({ code: "ollama_unavailable" }));
    }
  });

  it("o texto de quem publicou o modelo sai sem marcacao, e um nome fora do padrao nao entra", () => {
    const item = (href: string) => `<div data-result-count="1"></div><a href="${href}"><h2>x</h2><p>a &lt;b&gt; <img src=x onerror=1> &#39;c&#39;</p></a>`;
    expect(parseOllamaSearch(item("/dono/modelo"))[0]).toMatchObject({ name: "dono/modelo", description: "a <b> 'c'" });
    expect(() => parseOllamaSearch(item("/a/../../x"))).toThrow(expect.objectContaining({ code: "ollama_unavailable" }));
  });
});

describe("a pagina de versoes", () => {
  it("lista as que dao para baixar, com o tamanho: sem as de Mac (MLX) e sem o `latest` que repete outra", () => {
    const tags = parseOllamaTags(page("tags.html.txt"), "qwen3.5");
    expect(tags).toEqual([{ tag: "0.8b", bytes: 1_200_000_000 }, { tag: "9b", bytes: 6_600_000_000 }, { tag: "2b-q4_K_M", bytes: 1_900_000_000 }]);
  });

  it("um modelo so da nuvem nao tem versao nenhuma, e uma pagina ilegivel e indisponivel", () => {
    expect(parseOllamaTags('<a href="/library/grande:cloud">grande:cloud - 256K context window</a>', "grande")).toEqual([]);
    expect(() => parseOllamaTags("<html></html>", "grande")).toThrow(expect.objectContaining({ code: "ollama_unavailable" }));
  });
});

describe("o manifesto do registro", () => {
  it("da o tamanho e o sha256 do arquivo do modelo", () => {
    expect(parseOllamaManifest({ layers: [{ mediaType: "application/vnd.ollama.image.license", digest: "x", size: 1 }, model()] })).toEqual({ bytes: 5_225_376_192, sha256: SHA });
  });

  it("recusa o que nao e um arquivo so: outro formato, dois arquivos, um ajuste de outro modelo, resumo ou tamanho estranhos", () => {
    const adapter = { mediaType: "application/vnd.ollama.image.adapter", digest: `sha256:${SHA}`, size: 1 };
    for (const manifest of [
      null, {}, { layers: "x" }, { layers: [] }, { layers: [{ mediaType: "application/vnd.ollama.image.tensor", digest: `sha256:${SHA}`, size: 1 }] },
      { layers: [model(), model()] }, { layers: [model(), adapter] }, { layers: [model({ digest: "sha256:../../x" })] }, { layers: [model({ size: 0 })] }, { layers: [model({ size: 2 ** 41 })] },
    ]) {
      expect(() => parseOllamaManifest(manifest)).toThrow(expect.objectContaining({ code: "ollama_model_not_supported" }));
    }
  });
});

describe("a chamada", () => {
  const answer = (body: string, status = 200) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it("so fala com o Ollama, sem seguir redirecionamento e sem dizer de quem e o pedido", async () => {
    const fetchImpl = answer(page("search.html.txt"));
    await new HttpOllamaLibraryGateway(fetchImpl).search("Qwen & cia");

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://ollama.com/search?q=qwen%20%26%20cia");
    expect(init).toMatchObject({ redirect: "error", headers: { accept: "text/html", "user-agent": "timeline-api" } });
  });

  it("a mesma busca, em 10 minutos, nao sai de novo; o manifesto sai sempre", async () => {
    let clock = 0;
    const fetchImpl = answer(page("search.html.txt"));
    const library = new HttpOllamaLibraryGateway(fetchImpl, () => clock);
    await library.search("qwen");
    await library.search("QWEN");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    clock = 10 * 60 * 1000;
    await library.search("qwen");
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const registry = answer(JSON.stringify({ layers: [model()] }));
    const files = new HttpOllamaLibraryGateway(registry);
    await files.file({ name: "dono/modelo", tag: "8b" });
    await files.file({ name: "qwen3", tag: "8b" });
    expect(registry.mock.calls.map(([url]) => url)).toEqual(["https://registry.ollama.ai/v2/dono/modelo/manifests/8b", "https://registry.ollama.ai/v2/library/qwen3/manifests/8b"]);
  });

  it("fora do ar, resposta de erro, pagina enorme e texto que nao e JSON sao indisponivel; o que nao existe e nao encontrado", async () => {
    const down = vi.fn<typeof fetch>(async () => { throw new TypeError("fetch failed"); });
    await expect(new HttpOllamaLibraryGateway(down).search("qwen")).rejects.toMatchObject({ code: "ollama_unavailable" });
    await expect(new HttpOllamaLibraryGateway(answer("", 503)).search("qwen")).rejects.toMatchObject({ code: "ollama_unavailable" });
    await expect(new HttpOllamaLibraryGateway(answer("x".repeat(5 * 1024 * 1024))).search("qwen")).rejects.toMatchObject({ code: "ollama_unavailable" });
    await expect(new HttpOllamaLibraryGateway(answer("<html>")).file({ name: "a", tag: "b" })).rejects.toMatchObject({ code: "ollama_unavailable" });
    await expect(new HttpOllamaLibraryGateway(answer("", 404)).tags("nada")).rejects.toMatchObject({ code: "ollama_model_not_found" });
  });
});
