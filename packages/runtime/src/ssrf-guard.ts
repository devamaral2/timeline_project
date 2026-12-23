import { BlockList, isIP } from "node:net";

/** Resolve um nome em todos os enderecos dele (o `dns.lookup` com `all: true`); injetavel para os testes. */
export type DnsLookup = (hostname: string) => Promise<readonly string[]>;

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

const blocked = new BlockList();
// IPv4: o que nao e da internet publica (RFC 6890) e o que so existe dentro de uma rede (o cluster, o metadata do cloud).
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
// IPv6. Os enderecos IPv4 mapeados (`::ffff:a.b.c.d`) o `BlockList` confere pelas regras de IPv4.
for (const [network, prefix] of [
  // `::`, `::1` e os antigos "compativeis com IPv4" (`::127.0.0.1`).
  ["::", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** O endereco e de um host da internet publica? */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  return !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".svc", ".cluster.local"];

export interface GuardedTarget {
  url: URL;
  /** O endereco validado: a conexao vai a ele, e nao a um novo `lookup` (que um DNS malicioso poderia mudar). */
  address: string;
  /** Todos os que o nome resolveu, todos validados (o primeiro e `address`): quem conecta pode tentar o seguinte. */
  addresses: readonly string[];
}

export interface UrlGuard {
  /** Valida a URL e resolve o nome; recusa com `UnsafeUrlError` o que nao e um host publico de http ou https. */
  resolve(rawUrl: string): Promise<GuardedTarget>;
}

/**
 * A defesa contra SSRF das ferramentas que o modelo comanda (a leitura da web no worker e o proxy do navegador do box): so http e https, sem credencial na URL, sem nomes que so
 * existem dentro de uma rede (`localhost`, `*.cluster.local`, nome de servico sem ponto) e so enderecos publicos, para
 * o literal e para cada resposta do DNS. Quem segue um redirecionamento passa pelo guard de novo a cada salto.
 */
export function createUrlGuard(lookup: DnsLookup): UrlGuard {
  return {
    async resolve(rawUrl) {
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        throw new UnsafeUrlError(`Invalid URL: ${rawUrl}`);
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new UnsafeUrlError(`Only http and https URLs are allowed (got ${url.protocol})`);
      }
      if (url.username !== "" || url.password !== "") throw new UnsafeUrlError("URLs with credentials are not allowed");

      // O `URL` ja normaliza `2130706433` e `0x7f.1` para `127.0.0.1`; o IPv6 vem entre colchetes.
      const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
      if (isIP(host) !== 0) {
        if (!isPublicAddress(host)) throw new UnsafeUrlError(`The address ${host} is not a public address`);
        return { url, address: host, addresses: [host] };
      }
      if (!host.includes(".") || host === "localhost" || INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
        throw new UnsafeUrlError(`The host ${host} is an internal name`);
      }
      const addresses = await lookup(host);
      if (addresses.length === 0) throw new UnsafeUrlError(`The host ${host} did not resolve`);
      const internal = addresses.find((address) => !isPublicAddress(address));
      if (internal !== undefined) throw new UnsafeUrlError(`The host ${host} resolves to a non-public address (${internal})`);
      return { url, address: addresses[0] as string, addresses };
    },
  };
}
