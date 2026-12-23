import { describe, expect, it } from "vitest";
import { youtubeEmbedUrl } from "@/lib/notes/youtube";
import { documentPolicy, headerRules } from "./security-headers";

/** O que o Next aplica a um pedido com estes cabecalhos: cada regra vale quando todas as condicoes `has` casam. */
function headersFor(requestHeaders: Record<string, string> = {}, dev = false): Map<string, string> {
  const answer = new Map<string, string>();
  for (const rule of headerRules({ dev })) {
    const matches = (rule.has ?? []).every(({ key, value }) => new RegExp(`^${value}$`).test(requestHeaders[key] ?? ""));
    if (matches) for (const header of rule.headers) answer.set(header.key, header.value);
  }
  return answer;
}

const directive = (policy: string | undefined, name: string) =>
  policy?.split("; ").find((part) => part.startsWith(`${name} `));

describe("cabecalhos de seguranca", () => {
  it("recusa ser embutido em outro site e adivinhar o tipo do conteudo", () => {
    const headers = headersFor();

    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });

  it("aplica na pagina so os scripts com o codigo do pedido, sem liberar codigo embutido qualquer", () => {
    const policy = documentPolicy({ nonce: "abc123", dev: false });

    expect(directive(policy, "script-src")).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("object-src 'none'");
    // O resto continua so em aviso: nada daqui limita imagem, conexao, moldura ou estilo.
    expect(policy).not.toMatch(/default-src|style-src|img-src|connect-src|frame-src/);
  });

  it("so libera eval em desenvolvimento", () => {
    expect(documentPolicy({ nonce: "n", dev: false })).not.toContain("unsafe-eval");
    expect(directive(documentPolicy({ nonce: "n", dev: true }), "script-src")).toContain("'unsafe-eval'");
  });

  it("manda o navegador avisar no endereco do proprio app, pelos dois jeitos", () => {
    const headers = headersFor();

    expect(headers.get("Reporting-Endpoints")).toBe('csp="/api/csp-report"');
    for (const policy of [documentPolicy({ nonce: "n", dev: false }), headers.get("Content-Security-Policy"), headers.get("Content-Security-Policy-Report-Only")]) {
      expect(policy).toContain("report-uri /api/csp-report");
      expect(policy).toContain("report-to csp");
    }
  });

  it("avisa sobre o que nao e do proprio app, menos o player do YouTube", () => {
    const policy = headersFor().get("Content-Security-Policy-Report-Only");

    expect(directive(policy, "connect-src")).toBe("connect-src 'self'");
    expect(directive(policy, "frame-src")).toBe(`frame-src ${new URL(youtubeEmbedUrl({ id: "dQw4w9WgXcQ" })).origin}`);
    // Os scripts sao da politica aplicada: repeti-los aqui contaria cada bloqueio duas vezes.
    expect(policy).not.toMatch(/script-src|default-src/);
    expect(directive(headersFor({}, true).get("Content-Security-Policy-Report-Only"), "connect-src")).toContain("ws: wss:");
  });

  it("manda usar sempre https so quando o pedido publico e https, sem subdominios nem preload", () => {
    expect(headersFor({ "cf-visitor": '{"scheme":"https"}' }).get("Strict-Transport-Security")).toBe("max-age=31536000");

    expect(headersFor().get("Strict-Transport-Security")).toBeUndefined();
    expect(headersFor({ "cf-visitor": '{"scheme":"http"}' }).get("Strict-Transport-Security")).toBeUndefined();
    // O Caddy da worktree fala https e manda so este: fixar https no alias local quebraria o `http://`.
    expect(headersFor({ "x-forwarded-proto": "https" }).get("Strict-Transport-Security")).toBeUndefined();
  });
});
