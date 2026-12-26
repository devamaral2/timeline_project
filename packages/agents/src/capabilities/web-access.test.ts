import { describe, expect, it } from "vitest";
import { assembleAgent } from "../assemble-agent";
import { createFauxModel } from "../testing/faux";
import type { HttpPort, HttpRequest, HttpResponse } from "./http-port";
import type { DnsLookup } from "@repo/runtime/ssrf-guard";
import { createWebAccessCapability, htmlToText, type SearchPort } from "./web-access";

const lookup: DnsLookup = async (host) => {
  const table: Record<string, string[]> = {
    "example.com": ["93.184.216.34"],
    "other.example.com": ["93.184.216.35"],
    "evil.example.com": ["93.184.216.36"],
  };
  return table[host] ?? [];
};

type Route = Partial<HttpResponse> & { body?: string };
/** Um HTTP falso: devolve a resposta da URL e guarda o que foi pedido. */
function fakeHttp(routes: Record<string, Route>) {
  const requests: HttpRequest[] = [];
  const port: HttpPort = {
    async get(request) {
      requests.push(request);
      const route = routes[request.url.toString()];
      if (!route) return { status: 404, headers: {}, body: "", truncated: false };
      return { status: 200, headers: { "content-type": "text/html" }, body: "", truncated: false, ...route };
    },
  };
  return { port, requests };
}

/** Roda a ferramenta como o agente a chamaria. */
async function call(capability: ReturnType<typeof createWebAccessCapability>, name: string, params: object, signal?: AbortSignal) {
  const tool = capability.tools?.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  const result = await tool.execute("call-1", params, signal);
  return (result.content[0] as { text: string }).text;
}

describe("web-access", () => {
  it("le uma pagina publica: so o texto, com o titulo, e conecta ao endereco que o guard validou", async () => {
    const { port, requests } = fakeHttp({
      "https://example.com/a": {
        body: "<html><head><title> Ola  mundo </title><style>p{}</style></head><body><script>alert(1)</script><p>Primeiro</p><p>Segundo &amp; fim</p></body></html>",
      },
    });
    const web = createWebAccessCapability({ http: port, lookup });

    const text = await call(web, "web_read", { url: "https://example.com/a" });

    expect(text).toBe("Title: Ola mundo\n\nPrimeiro\nSegundo & fim");
    expect(requests[0]?.address).toBe("93.184.216.34");
  });

  it("nao chama a porta HTTP para um destino interno", async () => {
    const { port, requests } = fakeHttp({});
    const web = createWebAccessCapability({ http: port, lookup });

    for (const url of ["http://169.254.169.254/latest/meta-data/", "http://api.default.svc.cluster.local/", "http://127.0.0.1:3001/"]) {
      await expect(call(web, "web_read", { url })).rejects.toThrow(/not a public address|internal name/);
    }
    expect(requests).toEqual([]);
  });

  it("segue um redirecionamento publico e confere cada salto: um desvio para o interno nao passa", async () => {
    const { port, requests } = fakeHttp({
      "https://example.com/ok": { status: 302, headers: { location: "https://other.example.com/final" } },
      "https://other.example.com/final": { headers: { "content-type": "text/plain" }, body: "chegou" },
      "https://example.com/desvio": { status: 301, headers: { location: "http://169.254.169.254/latest/meta-data/" } },
      "https://example.com/relativo": { status: 302, headers: { location: "/ok" } },
    });
    const web = createWebAccessCapability({ http: port, lookup });

    expect(await call(web, "web_read", { url: "https://example.com/ok" })).toBe("chegou");
    expect(await call(web, "web_read", { url: "https://example.com/relativo" })).toBe("chegou");
    await expect(call(web, "web_read", { url: "https://example.com/desvio" })).rejects.toThrow(/not a public address/);
    expect(requests.map((request) => request.url.hostname)).not.toContain("169.254.169.254");
  });

  it("le por https o endereco http, em cada salto", async () => {
    const { port, requests } = fakeHttp({
      "https://example.com/a": { status: 302, headers: { location: "http://other.example.com/b" } },
      "https://other.example.com/b": { headers: { "content-type": "text/plain" }, body: "chegou" },
    });
    const web = createWebAccessCapability({ http: port, lookup });

    expect(await call(web, "web_read", { url: "http://example.com/a" })).toBe("chegou");
    expect(requests.map((request) => request.url.protocol)).toEqual(["https:", "https:"]);
  });

  it("diz que a pagina so responde por http, na falha do https e no desvio de volta", async () => {
    const down = createWebAccessCapability({ http: { get: async () => Promise.reject(new Error("connect ECONNREFUSED")) }, lookup });
    await expect(call(down, "web_read", { url: "http://example.com/a" })).rejects.toThrow(/tried over https and failed: connect ECONNREFUSED/);
    await expect(call(down, "web_read", { url: "https://example.com/a" })).rejects.toThrow(/^connect ECONNREFUSED$/);

    const { port, requests } = fakeHttp({ "https://example.com/a": { status: 301, headers: { location: "http://example.com/a" } } });
    await expect(call(createWebAccessCapability({ http: port, lookup }), "web_read", { url: "http://example.com/a" })).rejects.toThrow(/only https pages/);
    expect(requests).toHaveLength(1);
  });

  it("limita os redirecionamentos", async () => {
    const { port } = fakeHttp({ "https://example.com/loop": { status: 302, headers: { location: "/loop" } } });
    const web = createWebAccessCapability({ http: port, lookup, maxRedirects: 3 });

    await expect(call(web, "web_read", { url: "https://example.com/loop" })).rejects.toThrow(/Too many redirects/);
  });

  it("recusa o que nao e texto, o erro de status e corta o que passa do limite", async () => {
    const { port } = fakeHttp({
      "https://example.com/img": { headers: { "content-type": "image/png" } },
      "https://example.com/grande": { headers: { "content-type": "text/plain" }, body: "x".repeat(100) },
      "https://example.com/cortado": { headers: { "content-type": "text/plain" }, body: "abc", truncated: true },
    });
    const web = createWebAccessCapability({ http: port, lookup, maxChars: 10 });

    await expect(call(web, "web_read", { url: "https://example.com/img" })).rejects.toThrow(/not text/);
    await expect(call(web, "web_read", { url: "https://example.com/inexistente" })).rejects.toThrow(/status 404/);
    expect(await call(web, "web_read", { url: "https://example.com/grande" })).toBe(`${"x".repeat(10)}\n[truncated]`);
    expect(await call(web, "web_read", { url: "https://example.com/cortado" })).toBe("abc\n[truncated]");
  });

  it("passa o AbortSignal do agente para a porta HTTP", async () => {
    const { port, requests } = fakeHttp({ "https://example.com/a": { body: "oi" } });
    const web = createWebAccessCapability({ http: port, lookup });
    const controller = new AbortController();

    await call(web, "web_read", { url: "https://example.com/a" }, controller.signal);

    expect(requests[0]?.signal).toBe(controller.signal);
  });

  it("so oferece a busca quando ha um buscador, e devolve os resultados formatados", async () => {
    const { port } = fakeHttp({});
    const seen: { query: string; limit: number }[] = [];
    const search: SearchPort = {
      async search(query, { limit }) {
        seen.push({ query, limit });
        return [{ title: "Agenda", url: "https://example.com/agenda", snippet: "Sua agenda" }];
      },
    };

    const without = createWebAccessCapability({ http: port, lookup });
    const withSearch = createWebAccessCapability({ http: port, lookup, search });

    expect(without.tools?.map((tool) => tool.name)).toEqual(["web_read"]);
    expect(withSearch.tools?.map((tool) => tool.name)).toEqual(["web_search", "web_read"]);
    expect(await call(withSearch, "web_search", { query: "agenda", limit: 99 })).toBe(
      "1. Agenda\nhttps://example.com/agenda\nSua agenda",
    );
    expect(seen).toEqual([{ query: "agenda", limit: 10 }]);
  });

  it("so entra no contexto do modelo quando esta ativa", async () => {
    const { port } = fakeHttp({});
    const web = createWebAccessCapability({ http: port, lookup });
    const { model, streamFn } = await createFauxModel();

    const off = await assembleAgent({ model, streamFn, capabilities: [web], active: [] });
    const on = await assembleAgent({ model, streamFn, capabilities: [web], active: ["web-access"] });

    expect(off.agent.state.tools).toEqual([]);
    expect(off.agent.state.systemPrompt).not.toContain("web");
    expect(on.agent.state.tools.map((tool) => tool.name)).toEqual(["web_read"]);
    expect(on.agent.state.systemPrompt).toContain("public web");
  });

  it("htmlToText tira script, estilo e comentario", () => {
    expect(htmlToText("<!-- c --><div>a<br>b</div><svg><path/></svg><noscript>x</noscript>")).toBe("a\nb");
  });

  it("htmlToText desfaz as entidades uma vez so e nao trava com 1 MB de marcas abertas", () => {
    expect(htmlToText("<p>&amp;lt;b&amp;gt; e &lt;i&gt;</p>").trim()).toBe("&lt;b&gt; e <i>");
    const hostile = `${"<script".repeat(120_000)}${"<".repeat(120_000)}${"<div".repeat(120_000)}${"<!--".repeat(120_000)}`;
    expect(typeof htmlToText(hostile)).toBe("string");
  });
});
