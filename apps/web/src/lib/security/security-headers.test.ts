import { describe, expect, it } from "vitest";
import { youtubeEmbedUrl } from "@/lib/notes/youtube";
import { securityHeaders } from "./security-headers";

const headerValue = (key: string, dev = false) => securityHeaders({ dev }).find((header) => header.key === key)?.value ?? "";

describe("cabecalhos de seguranca", () => {
  it("recusa ser embutido em outro site e adivinhar o tipo do conteudo", () => {
    expect(headerValue("X-Frame-Options")).toBe("DENY");
    expect(headerValue("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(headerValue("X-Content-Type-Options")).toBe("nosniff");
    expect(headerValue("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });

  it("nao restringe de verdade o que a tela carrega", () => {
    expect(headerValue("Content-Security-Policy")).not.toMatch(/default-src|script-src|style-src|img-src|connect-src|frame-src/);
  });

  it("avisa sobre o que nao e do proprio app, menos o player do YouTube", () => {
    const policy = headerValue("Content-Security-Policy-Report-Only");

    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("connect-src 'self';");
    expect(policy).toContain(`frame-src ${new URL(youtubeEmbedUrl({ id: "dQw4w9WgXcQ" })).origin}`);
  });

  it("so libera eval e WebSocket em desenvolvimento", () => {
    expect(headerValue("Content-Security-Policy-Report-Only")).not.toMatch(/unsafe-eval|ws:/);
    expect(headerValue("Content-Security-Policy-Report-Only", true)).toMatch(/'unsafe-eval'.*ws: wss:/);
  });
});
