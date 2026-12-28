import type { RequestOptions } from "node:https";

/** Conecta aos enderecos que a guarda ja conferiu, e nao a um novo `lookup`, que um DNS malicioso poderia mudar. */
export function pinnedLookup(addresses: readonly string[]): NonNullable<RequestOptions["lookup"]> {
  const found = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  return (_hostname, options, callback) => {
    // Com `all: true` o node pede a lista; sem ele, um endereco so.
    if (options.all) return callback(null, found);
    const [first] = found;
    return callback(null, first?.address ?? "", first?.family);
  };
}
