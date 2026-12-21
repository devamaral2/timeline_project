/** Gera um par do vault no formato das variaveis. Usado por `pnpm vault:keygen` e pelos testes. */
import { generateKeyPairSync } from "node:crypto";
import { formatVersionedKey, MAX_KEY_VERSION } from "./format";

export interface VaultKeyPair {
  /** O valor de `VAULT_PUBLIC_KEY`. Nao e segredo. */
  publicKey: string;
  /** O valor de `VAULT_PRIVATE_KEY`, que so o worker recebe. */
  privateKey: string;
}

export function generateVaultKeyPair(version: number): VaultKeyPair {
  if (!Number.isInteger(version) || version < 1 || version > MAX_KEY_VERSION) {
    throw new RangeError(`A versao do par e um inteiro de 1 a ${MAX_KEY_VERSION}.`);
  }
  const { publicKey, privateKey } = generateKeyPairSync("x25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return { publicKey: formatVersionedKey(version, publicKey), privateKey: formatVersionedKey(version, privateKey) };
}
