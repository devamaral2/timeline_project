import type { LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";

/** Responde ao `net` so com os enderecos que a guarda de SSRF ja validou, seja qual for o nome pedido. */
export function pinnedLookup(addresses: readonly string[]): LookupFunction {
  const entries = addresses.map((address): LookupAddress => ({ address, family: isIP(address) }));
  return (_hostname, options, callback) => {
    // Com `all` o node pede a lista; sem ele, um endereco so.
    if (options.all) callback(null, entries);
    else callback(null, entries[0]?.address ?? "", entries[0]?.family);
  };
}
