/** A chave publica do vault que combina com a privada atual (ADR 0066). A privada nunca vai para mensagem nem tela. */
import { createPrivateKey, createPublicKey } from "node:crypto";
import { formatVersionedKey, parseVersionedKey } from "../../packages/vault/src/format.ts";

/** `entry` e uma chave `vN:<PKCS8 base64url>`; `undefined` quando nao esta nesse formato. */
export function vaultPublicKeyOf(entry) {
  const parsed = parseVersionedKey(entry);
  if (!parsed) return undefined;
  try {
    const key = createPrivateKey({ key: parsed.der, format: "der", type: "pkcs8" });
    if (key.asymmetricKeyType !== "x25519") return undefined;
    return formatVersionedKey(parsed.version, createPublicKey(key).export({ format: "der", type: "spki" }));
  } catch {
    return undefined;
  }
}
