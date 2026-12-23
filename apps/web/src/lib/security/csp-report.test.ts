// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cspReportHandler } from "./csp-report";

function endpoint() {
  const lines: string[] = [];
  let time = 1_000_000;
  const handle = cspReportHandler({ log: (line) => lines.push(line), now: () => time });
  const send = (body: unknown, { type = "application/csp-report", headers = {} }: { type?: string; headers?: Record<string, string> } = {}) =>
    handle(new Request("http://web.test/api/csp-report", { method: "POST", headers: { "content-type": type, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { send, lines, handle, advance: (ms: number) => (time += ms), logged: () => lines.map((line) => JSON.parse(line.slice(line.indexOf("{")))) };
}

/** O formato do `report-uri`, como o Firefox manda. */
const legacy = (report: Record<string, unknown> = {}) => ({
  "csp-report": {
    "document-uri": "https://web.example.com/maria.silva/notas/diario-da-maria?busca=salario#t-3",
    referrer: "https://web.example.com/maria.silva",
    "violated-directive": "script-src-elem",
    "effective-directive": "script-src-elem",
    "original-policy": "script-src 'self' 'nonce-abc'",
    disposition: "enforce",
    "blocked-uri": "https://evil.example.net/x.js?email=maria@example.com",
    "source-file": "https://web.example.com/_next/static/chunks/app.js?v=1",
    "line-number": 3,
    "column-number": 14,
    "script-sample": "const senha = 'segredo'",
    ...report,
  },
});

/** O formato do `report-to` (Reporting API), como o Chrome manda. */
const modern = (body: Record<string, unknown> = {}) => ({
  type: "csp-violation",
  age: 12,
  url: "https://web.example.com/maria.silva",
  user_agent: "Navegador/1.0",
  body: {
    documentURL: "https://web.example.com/maria.silva/tarefas/01JABC?x=1",
    blockedURL: "inline",
    effectiveDirective: "script-src-elem",
    disposition: "enforce",
    sample: "alert(1)",
    ...body,
  },
});

describe("endereco dos avisos da politica de conteudo", () => {
  it("registra o aviso do formato antigo sem query, sem trecho e sem quem e a pessoa", async () => {
    const { send, logged, lines } = endpoint();

    const response = await send(legacy());

    expect(response.status).toBe(204);
    expect(logged()).toEqual([
      {
        directive: "script-src-elem",
        disposition: "enforce",
        blocked: "https://evil.example.net",
        page: "/:id/notas/:id",
        source: "/_next/static/chunks/app.js",
        line: 3,
        column: 14,
      },
    ]);
    expect(lines.join()).not.toMatch(/maria|salario|segredo|example\.com\//);
  });

  it("registra cada aviso do formato novo e ignora o que nao e da politica", async () => {
    const { send, logged, lines } = endpoint();

    const response = await send([modern(), { type: "deprecation", url: "https://web.example.com/u", body: {} }, modern({ blockedURL: "data:text/javascript,alert(1)", disposition: "report" })], {
      type: "application/reports+json; charset=utf-8",
    });

    expect(response.status).toBe(204);
    expect(logged()).toEqual([
      { directive: "script-src-elem", disposition: "enforce", blocked: "inline", page: "/:id/tarefas/:id" },
      { directive: "script-src-elem", disposition: "report", blocked: "data:", page: "/:id/tarefas/:id" },
    ]);
    expect(lines.join()).not.toMatch(/maria|alert|Navegador/);
  });

  it.each([
    ["outro tipo de conteudo", legacy(), "application/json", 415],
    // Nomes que todo objeto do JavaScript ja tem nao sao formatos.
    ["o tipo `constructor`", [{ directive: "script-src" }], "constructor", 415],
    ["o tipo `__proto__`", legacy(), "__proto__", 415],
    ["texto que nao e JSON", "{", "application/csp-report", 400],
    ["objeto sem csp-report", { outro: 1 }, "application/csp-report", 400],
    ["diretiva inventada", legacy({ "effective-directive": "x\nfalso", "violated-directive": undefined }), "application/csp-report", 400],
    ["lista no formato antigo", [legacy()], "application/csp-report", 400],
    ["objeto no formato novo", modern(), "application/reports+json", 400],
  ])("recusa %s sem registrar nada", async (_name, body, type, status) => {
    const { send, lines } = endpoint();

    expect((await send(body, { type })).status).toBe(status);
    expect(lines).toEqual([]);
  });
});

const from = (address: string) => ({ headers: { "cf-connecting-ip": address } });

describe("limites do endereco dos avisos", () => {
  it("recusa um corpo maior que o teto, mesmo sem o tamanho declarado", async () => {
    const { handle, lines, send } = endpoint();
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024;
        controller.enqueue(new Uint8Array(1024).fill(32));
      },
    });

    const response = await handle(new Request("http://web.test/api/csp-report", { method: "POST", headers: { "content-type": "application/csp-report" }, body: endless, duplex: "half" } as RequestInit));

    expect(response.status).toBe(413);
    // Parou de ler logo depois do teto, em vez de guardar tudo.
    expect(sent).toBeLessThan(64 * 1024);
    expect((await send(legacy({ "script-sample": "x".repeat(40_000) }))).status).toBe(413);
    expect(lines).toEqual([]);
  });

  it("para de aceitar de um endereco que passou do limite, sem parar os outros, e volta no minuto seguinte", async () => {
    const { send, advance } = endpoint();
    for (let i = 0; i < 30; i++) expect((await send(legacy(), from("203.0.113.7"))).status).toBe(204);

    const refused = await send(legacy(), from("203.0.113.7"));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect((await send(legacy(), from("203.0.113.8"))).status).toBe(204);

    advance(60_000);
    expect((await send(legacy(), from("203.0.113.7"))).status).toBe(204);
  });

  it("conta um IPv6 pela rede /64, e quem vem sem endereco divide um limite so", async () => {
    const { send } = endpoint();
    for (let i = 0; i < 30; i++) await send(legacy(), from(`2001:db8:1:2::${i.toString(16)}`));
    for (let i = 0; i < 30; i++) await send(legacy());

    expect((await send(legacy(), from("2001:0db8:0001:0002:ffff::1"))).status).toBe(429);
    expect((await send(legacy())).status).toBe(429);
    expect((await send(legacy(), from("2001:db8:1:3::1"))).status).toBe(204);
  });

  it("tem um teto no total, seja quantos enderecos forem", async () => {
    const { send, lines } = endpoint();
    for (let i = 0; i < 300; i++) expect((await send(legacy(), from(`198.51.${Math.floor(i / 200)}.${i % 200}`))).status).toBe(204);

    expect((await send(legacy(), from("203.0.113.250"))).status).toBe(429);
    expect(lines).toHaveLength(300);
  });

  it("cada aviso de uma lista conta no limite, e uma lista registra no maximo dez", async () => {
    const { send, lines } = endpoint();
    const batch = Array.from({ length: 40 }, () => modern());
    const options = { type: "application/reports+json", ...from("203.0.113.9") };

    expect((await send(batch, options)).status).toBe(204);
    expect(lines).toHaveLength(10);
    await send(batch, options);
    await send(batch, options);
    expect((await send(batch, options)).status).toBe(429);
    expect(lines).toHaveLength(30);
  });
});
