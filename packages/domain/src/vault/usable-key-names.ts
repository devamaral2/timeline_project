import type { VaultKeyRecord } from "./ports/vault-key-store";

/** Os servicos cuja chave uma execucao pode usar: a regra de `findUsable`, sobre a lista. A chave em conferencia nao abre nada. */
export function usableKeyNames(keys: readonly VaultKeyRecord[]): Set<string> {
  return new Set(keys.filter(({ slot, status }) => slot === "current" && status === "valid").map(({ name }) => name));
}
