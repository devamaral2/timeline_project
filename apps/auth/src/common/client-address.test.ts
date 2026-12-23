import { describe, expect, it } from "vitest";
import { clientAddressOf, rateLimitAddress, trustedProxiesOf } from "./client-address";

describe("endereco atras de um proxy", () => {
  it("reconhece o proxy IPv4 que chega escrito como IPv6, e devolve o endereco na forma IPv4", () => {
    const trusted = trustedProxiesOf("10.42.0.0/16");

    expect(clientAddressOf("::ffff:10.42.0.9", "203.0.113.7", trusted)).toBe("203.0.113.7");
    expect(clientAddressOf("::ffff:192.0.2.9", "203.0.113.7", trusted)).toBe("192.0.2.9");
  });
});

describe("o endereco como sujeito de um limite", () => {
  it("um IPv6 conta pela rede /64, que e de uma pessoa so: trocar o fim nao abre um balde novo", () => {
    expect(rateLimitAddress("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(rateLimitAddress("2001:0db8:0001:0002::1"));
    expect(rateLimitAddress("2001:db8:1:2::1")).not.toBe(rateLimitAddress("2001:db8:1:3::1"));
    expect(rateLimitAddress("2001:db8::1")).toBe("2001:db8:0:0::/64");
  });

  it("um IPv4 conta inteiro, e sem endereco conta como desconhecido", () => {
    expect(rateLimitAddress("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitAddress(null)).toBe("unknown");
  });
});
