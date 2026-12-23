import { afterEach, describe, expect, it } from "vitest";
import { getRuntimeEnv } from "../config/env";
import { createTestApp, type TestApp } from "../testing/create-test-app";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** O endereco que o auth guarda do pedido: o que vai para a sessao, para a auditoria e para os limites. */
async function addressSeen(trusted: string | undefined, header?: string): Promise<string | null> {
  app = await createTestApp(trusted === undefined ? {} : { AUTH_TRUSTED_PROXIES: trusted });
  const response = await fetch(`${app.url}/testing/request-context`, { headers: header === undefined ? {} : { "cf-connecting-ip": header } });
  return ((await response.json()) as { ipAddress: string | null }).ipAddress;
}

describe("o endereco de quem esta do outro lado", () => {
  it("sem proxies de confianca configurados, o cabecalho e ignorado e vale o socket", async () => {
    expect(await addressSeen(undefined, "203.0.113.7")).toBe("127.0.0.1");
  });

  it("o cabecalho de quem nao e proxy de confianca e ignorado", async () => {
    expect(await addressSeen("10.42.0.0/16", "203.0.113.7")).toBe("127.0.0.1");
  });

  it.each(["127.0.0.1", "127.0.0.0/8", "10.42.0.0/16, 127.0.0.1/32"])("de um proxy de confianca (%s), vale o cabecalho", async (trusted) => {
    expect(await addressSeen(trusted, "203.0.113.7")).toBe("203.0.113.7");
  });

  it("aceita um endereco IPv6 no cabecalho", async () => {
    expect(await addressSeen("127.0.0.1", "2001:db8::1")).toBe("2001:db8::1");
  });

  it.each(["203.0.113.7, 198.51.100.1", "nao-e-endereco", ""])("um cabecalho que nao e um unico endereco (%j) nao vale", async (header) => {
    expect(await addressSeen("127.0.0.1", header)).toBe("127.0.0.1");
  });

  it("sem o cabecalho, o proxy de confianca vale por si", async () => {
    expect(await addressSeen("127.0.0.1")).toBe("127.0.0.1");
  });
});

it.each(["rede-interna", "10.42.0.0/99", "10.42.0.0/", "::1/129"])("uma lista de proxies escrita errada (%s) nao sobe calada", (value) => {
  expect(() =>
    getRuntimeEnv({
      AUTH_WEB_APP_URL: "https://web.example.test",
      AUTH_KEY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64url"),
      AUTH_TRUSTED_PROXIES: value,
    }),
  ).toThrow("AUTH_TRUSTED_PROXIES");
});
