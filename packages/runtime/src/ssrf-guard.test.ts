import { describe, expect, it } from "vitest";
import { createUrlGuard, isPublicAddress, UnsafeUrlError, type DnsLookup } from "./ssrf-guard";

const dns = (table: Record<string, string[]>): DnsLookup => async (host) => table[host] ?? [];
const guard = createUrlGuard(dns({ "example.com": ["93.184.216.34"], "rebind.example.com": ["93.184.216.34", "10.0.0.7"] }));

describe("guard de SSRF", () => {
  it("aceita um host publico e devolve o endereco validado", async () => {
    const target = await guard.resolve("https://example.com/a?b=1");

    expect(target.address).toBe("93.184.216.34");
    expect(target.url.pathname).toBe("/a");
  });

  it("aceita um endereco publico literal, em IPv4 e IPv6", async () => {
    await expect(guard.resolve("http://93.184.216.34/")).resolves.toMatchObject({ address: "93.184.216.34" });
    await expect(guard.resolve("http://[2606:2800:220:1:248:1893:25c8:1946]/")).resolves.toBeTruthy();
  });

  it.each([
    "http://127.0.0.1/",
    "http://127.1/",
    "http://2130706433/",
    "http://0x7f.0.0.1/",
    "http://0.0.0.0/",
    "http://10.1.2.3/",
    "http://172.16.0.1/",
    "http://172.31.255.255/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://100.64.0.1/",
    "http://198.18.0.1/",
    "http://224.0.0.1/",
    "http://255.255.255.255/",
    "http://[::1]/",
    "http://[::]/",
    "http://[fe80::1]/",
    "http://[fc00::1]/",
    "http://[fd12:3456::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[64:ff9b::7f00:1]/",
    "http://[2002:7f00:1::]/",
    "http://[::127.0.0.1]/",
    "http://[fec0::1]/",
    "http://[64:ff9b:1::7f00:1]/",
  ])("recusa o endereco que nao e publico: %s", async (url) => {
    await expect(guard.resolve(url)).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it.each([
    "http://localhost/",
    "http://localhost./",
    "http://app.localhost/",
    "http://api.default.svc.cluster.local/",
    "http://api.default.svc/",
    "http://api/",
    "http://printer.local/",
    "http://db.internal/",
  ])("recusa o nome que so existe dentro de uma rede: %s", async (url) => {
    await expect(guard.resolve(url)).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it("recusa um nome publico que o DNS resolve para um endereco interno, mesmo que um dos enderecos seja publico", async () => {
    await expect(guard.resolve("http://rebind.example.com/")).rejects.toThrow(/resolves to a non-public address \(10\.0\.0\.7\)/);
  });

  it("recusa o que nao e http, a credencial na URL, a URL invalida e o nome que nao resolve", async () => {
    await expect(guard.resolve("file:///etc/passwd")).rejects.toThrow(/Only http and https/);
    await expect(guard.resolve("ftp://example.com/")).rejects.toThrow(/Only http and https/);
    await expect(guard.resolve("gopher://example.com/")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(guard.resolve("http://user:pass@example.com/")).rejects.toThrow(/credentials/);
    await expect(guard.resolve("not a url")).rejects.toThrow(/Invalid URL/);
    await expect(guard.resolve("http://sumiu.example.org/")).rejects.toThrow(/did not resolve/);
  });

  it("isPublicAddress separa as faixas", () => {
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    expect(isPublicAddress("172.32.0.1")).toBe(true);
    expect(isPublicAddress("172.15.255.255")).toBe(true);
    expect(isPublicAddress("100.63.255.255")).toBe(true);
    expect(isPublicAddress("2001:4860:4860::8888")).toBe(true);
    expect(isPublicAddress("172.16.0.0")).toBe(false);
    expect(isPublicAddress("::ffff:10.0.0.1")).toBe(false);
    expect(isPublicAddress("not-an-ip")).toBe(false);
  });
});
