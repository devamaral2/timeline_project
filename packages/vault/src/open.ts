/** A entrada de abrir (`@repo/vault/open`), e a de recifrar na troca do par. So o worker a importa (`test/arquitetura`). */
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { VaultConfigError, VaultNotConfiguredError, VaultOpenError, VaultUnknownVersionError } from "./errors";
import { bindingAad, HPKE_INFO, parseVersionedKey, type SealedSecret, type VaultBinding } from "./format";
import { hpkeOpen } from "./hpke-open";
import { sealSecret } from "./seal";

export {
  VaultConfigError,
  VaultError,
  type VaultErrorCode,
  VaultNotConfiguredError,
  VaultOpenError,
  VaultUnknownVersionError,
} from "./errors";
export type { SealedSecret, VaultBinding } from "./format";

/** As chaves privadas do worker: a atual e, durante uma troca, a anterior. */
export interface VaultKeyring {
  currentVersion: number;
  keys: ReadonlyMap<number, KeyObject>;
}

/** Le `VAULT_PRIVATE_KEY`: `vN:<PKCS8 em base64url>`, ou `atual,anterior`. */
export function loadVaultKeyring(value: string | undefined): VaultKeyring {
  if (!value?.trim()) throw new VaultNotConfiguredError("VAULT_PRIVATE_KEY");
  const entries = value.split(",");
  const keys = new Map<number, KeyObject>();
  for (const entry of entries) {
    const parsed = parseVersionedKey(entry);
    const key = parsed && x25519PrivateKey(parsed.der);
    if (!(parsed && key) || keys.has(parsed.version)) throw new VaultConfigError("VAULT_PRIVATE_KEY");
    keys.set(parsed.version, key);
  }
  const [currentVersion] = keys.keys();
  if (currentVersion === undefined || keys.size > 2) throw new VaultConfigError("VAULT_PRIVATE_KEY");
  return { currentVersion, keys };
}

function x25519PrivateKey(der: Buffer): KeyObject | undefined {
  try {
    const key = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    return key.asymmetricKeyType === "x25519" ? key : undefined;
  } catch {
    return undefined;
  }
}

/** Abre um texto cifrado. A pessoa e o nome sao os da linha pedida: com outros, nao abre. */
export function openSecret(keyring: VaultKeyring, binding: VaultBinding, sealed: SealedSecret): string {
  const privateKey = keyring.keys.get(sealed.keyVersion);
  if (!privateKey) throw new VaultUnknownVersionError(sealed.keyVersion);
  try {
    const { enc, ciphertext } = sealed;
    const aad = bindingAad(sealed.keyVersion, binding);
    return hpkeOpen(privateKey, { info: HPKE_INFO, aad, enc, ciphertext }).toString("utf8");
  } catch {
    // O erro do Node e descartado de proposito: o que sai daqui e sempre o mesmo, sem nada do que veio.
    throw new VaultOpenError();
  }
}

/**
 * Recifra para a versao atual do chaveiro, na troca do par (ADR 0066): a publica sai da privada, que e o que o worker tem. O
 * valor aberto nao sai desta funcao. Os erros sao os de `openSecret`.
 */
export function resealSecret(keyring: VaultKeyring, binding: VaultBinding, sealed: SealedSecret): SealedSecret {
  const value = openSecret(keyring, binding, sealed);
  // `loadVaultKeyring` garante que a atual esta no chaveiro.
  const current = keyring.keys.get(keyring.currentVersion) as KeyObject;
  return sealSecret({ version: keyring.currentVersion, key: createPublicKey(current) }, binding, value);
}
