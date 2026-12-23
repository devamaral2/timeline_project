import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM sobre a chave privada de assinatura, com uma KEK que vive so no
 * ambiente (`AUTH_KEY_ENCRYPTION_KEY`). O objetivo e que um dump do banco —
 * backup vazado, replica lida por engano — nao baste para forjar um JWT: sem a
 * KEK o campo e ruido.
 *
 * O texto cifrado fica amarrado ao identificador da chave (o `kid`, como dado
 * autenticado): o de uma linha nao abre no lugar do de outra. A marca tem de
 * ter os 16 bytes inteiros, porque o GCM aceitaria um pedaco dela.
 *
 * Formato: `v2.iv.tag.ciphertext`, os tres ultimos em base64url. O IV vai junto
 * porque precisa ser unico por operacao, nao secreto.
 */
const FORMAT = "v2";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
export const AUTH_TAG_BYTES = 16;

export function readKeyEncryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new Error("AUTH_KEY_ENCRYPTION_KEY must be 32 bytes encoded in base64");
  }
  return key;
}

export function isBoundSecret(encoded: string): boolean {
  return encoded.startsWith(`${FORMAT}.`);
}

export function encryptSecret(plaintext: string, key: Buffer, keyId: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(Buffer.from(keyId, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [FORMAT, ...[iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url"))].join(".");
}

export function decryptSecret(encoded: string, key: Buffer, keyId: string): string {
  const parts = encoded.split(".");
  if (parts.length !== 4 || !isBoundSecret(encoded)) throw new Error("Malformed encrypted secret");

  const [iv, tag, ciphertext] = parts.slice(1).map((part) => Buffer.from(part, "base64url")) as [Buffer, Buffer, Buffer];
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  decipher.setAAD(Buffer.from(keyId, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
