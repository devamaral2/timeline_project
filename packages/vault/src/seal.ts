/**
 * A entrada de cifrar (`@repo/vault/seal`), a unica que a API importa. So conhece a chave publica: nada daqui, nem do que
 * este arquivo importa, abre um texto cifrado.
 */
import { createCipheriv, createPublicKey, encapsulate, type KeyObject } from "node:crypto";
import { VaultConfigError, VaultNotConfiguredError } from "./errors";
import { bindingAad, HPKE_INFO, parseVersionedKey, type SealedSecret, type VaultBinding } from "./format";
import { AEAD, keySchedule, TAG_BYTES } from "./hpke-schedule";

export { VaultConfigError, VaultError, type VaultErrorCode, VaultNotConfiguredError } from "./errors";
export type { SealedSecret, VaultBinding } from "./format";

export interface VaultPublicKey {
  version: number;
  key: KeyObject;
}

/** Le `VAULT_PUBLIC_KEY` (`vN:<SPKI em base64url>`). */
export function loadVaultPublicKey(value: string | undefined): VaultPublicKey {
  if (!value?.trim()) throw new VaultNotConfiguredError("VAULT_PUBLIC_KEY");
  const parsed = parseVersionedKey(value);
  const key = parsed && x25519PublicKey(parsed.der);
  if (!(parsed && key)) throw new VaultConfigError("VAULT_PUBLIC_KEY");
  return { version: parsed.version, key };
}

/** O tipo e conferido: o `encapsulate` escolhe o KEM pela chave, e uma chave RSA ou EC colada aqui usaria outro. */
function x25519PublicKey(der: Buffer): KeyObject | undefined {
  try {
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    return key.asymmetricKeyType === "x25519" ? key : undefined;
  } catch {
    return undefined;
  }
}

/** Cifra `value` para o par, ligado a pessoa, ao nome e a versao do par (HPKE, RFC 9180, `SingleShotSeal`). */
export function sealSecret(publicKey: VaultPublicKey, binding: VaultBinding, value: string): SealedSecret {
  const { sharedKey, ciphertext: enc } = encapsulate(publicKey.key);
  const { key, nonce } = keySchedule(sharedKey, HPKE_INFO);
  const cipher = createCipheriv(AEAD, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(bindingAad(publicKey.version, binding));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { keyVersion: publicKey.version, enc, ciphertext: Buffer.concat([body, cipher.getAuthTag()]) };
}
