import { BlockList, isIP } from "node:net";

/**
 * O endereco de quem esta do outro lado (ADR 0083). O socket do auth e quase sempre um proxy (o Traefik ou o web); o
 * endereco de quem chamou vem neste cabecalho, que a Cloudflare escreve na borda e o web repassa. Ele so vale quando o
 * socket esta na lista de proxies de confianca: de qualquer outro, o cabecalho e texto de quem chama.
 */
export const CLIENT_ADDRESS_HEADER = "cf-connecting-ip";

/** `AUTH_TRUSTED_PROXIES`: enderecos ou redes (`10.42.0.0/16`), separados por virgula. */
export function trustedProxiesOf(list: string): BlockList {
  const trusted = new BlockList();
  for (const entry of list.split(",").map((item) => item.trim()).filter(Boolean)) {
    const [address = "", prefix, ...rest] = entry.split("/");
    const family = isIP(address);
    const bits = family === 4 ? 32 : 128;
    const valid = family !== 0 && rest.length === 0 && (prefix === undefined || (/^\d+$/.test(prefix) && Number(prefix) <= bits));
    if (!valid) throw new Error(`AUTH_TRUSTED_PROXIES: "${entry}" nao e um endereco nem uma rede`);
    const type = family === 4 ? "ipv4" : "ipv6";
    if (prefix === undefined) trusted.addAddress(address, type);
    else trusted.addSubnet(address, Number(prefix), type);
  }
  return trusted;
}

/** Um IPv4 que o servidor ve escrito como IPv6 (`::ffff:a.b.c.d`) volta a forma IPv4. */
function plain(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  return mapped && isIP(mapped) === 4 ? mapped : address;
}

export function clientAddressOf(socketAddress: string | null, header: string | string[] | undefined, trusted: BlockList | undefined): string | null {
  const peer = socketAddress === null ? null : plain(socketAddress);
  if (peer === null || !trusted?.check(peer, isIP(peer) === 6 ? "ipv6" : "ipv4")) return peer;
  // Um valor so: uma lista quer dizer que alguem acrescentou ao que veio, e nao se sabe qual parte e verdade.
  const claimed = typeof header === "string" ? header.trim() : "";
  return isIP(claimed) ? plain(claimed) : peer;
}

/**
 * O endereco como sujeito de um limite. Um IPv6 conta pela rede /64, que e a que uma pessoa recebe: dentro dela ha
 * enderecos de sobra para abrir um balde novo a cada tentativa.
 */
export function rateLimitAddress(address: string | null): string {
  if (address === null) return "unknown";
  if (isIP(address) !== 6) return address;
  // O `URL` escreve o IPv6 na forma canonica; falta abrir o `::` para pegar os quatro primeiros grupos.
  const canonical = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1);
  const [head = "", tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return `${groups.slice(0, 4).join(":")}::/64`;
}
