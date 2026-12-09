import { describe, expect, test } from "vitest";
import { assertPublicHttpUrl, clipMarkdown, PageRefusedError } from "./web-search";

describe("assertPublicHttpUrl", () => {
  test.each([
    "https://pt.wikipedia.org/wiki/Coxinha",
    "http://www.tacoonline.com.br/alimentos?x=1#y",
    "https://8.8.8.8/",
    "https://[2606:4700:4700::1111]/",
  ])("aceita %s", (address) => {
    expect(assertPublicHttpUrl(address).href).toBe(new URL(address).href);
  });

  test.each([
    ["ftp://exemplo.com/arquivo", "só http e https"],
    ["file:///etc/passwd", "só http e https"],
    ["javascript:alert(1)", "só http e https"],
    ["isso nao e endereco", "Endereço inválido"],
    ["http://localhost:3000/", "público"],
    ["http://app.localhost/", "público"],
    ["http://127.0.0.1/", "público"],
    ["http://127.1/", "público"],
    ["http://0x7f.0.0.1/", "público"],
    ["http://2130706433/", "público"],
    ["http://10.0.0.5/", "público"],
    ["http://172.16.0.1/", "público"],
    ["http://172.31.255.255/", "público"],
    ["http://192.168.1.10/", "público"],
    ["http://169.254.169.254/latest/meta-data", "público"],
    ["http://0.0.0.0/", "público"],
    ["http://100.64.0.1/", "público"],
    ["http://[::1]/", "público"],
    ["http://[::ffff:127.0.0.1]/", "público"],
    ["http://[::ffff:7f00:1]/", "público"],
    ["http://[fe80::1]/", "público"],
    ["http://[fd00::1]/", "público"],
    ["http://servidor/", "público"],
    ["http://api.internal/", "público"],
    ["http://impressora.local/", "público"],
    ["https://usuario:senha@exemplo.com/", "credenciais"],
  ])("recusa %s", (address, reason) => {
    expect(() => assertPublicHttpUrl(address)).toThrow(PageRefusedError);
    expect(() => assertPublicHttpUrl(address)).toThrow(reason);
  });
});

describe("clipMarkdown", () => {
  test("texto dentro do limite fica como está", () => {
    expect(clipMarkdown("# Título\n\ncorpo", 100)).toEqual({ markdown: "# Título\n\ncorpo", truncated: false });
  });

  test("texto maior que o limite é cortado e avisa", () => {
    const clipped = clipMarkdown("a".repeat(50), 10);
    expect(clipped.truncated).toBe(true);
    expect(clipped.markdown.startsWith("a".repeat(10))).toBe(true);
    expect(clipped.markdown).toContain("cortado");
  });
});
