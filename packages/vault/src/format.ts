/** O que cifrar e abrir partilham: o formato das chaves nas variaveis, o que se guarda e a que o texto cifrado fica ligado. */

/** A pessoa e o nome da chave. Quem abre os tira da linha do banco, nunca do proprio texto cifrado. */
export interface VaultBinding {
  userId: string;
  name: string;
}

/** O que se guarda de uma chave cifrada. */
export interface SealedSecret {
  /** A versao do par para o qual foi cifrada. */
  keyVersion: number;
  /** A chave encapsulada da HPKE (32 bytes). */
  enc: Uint8Array;
  /** O texto cifrado seguido da etiqueta do AES-GCM (16 bytes). */
  ciphertext: Uint8Array;
}

/** O `info` da HPKE: separa este uso de qualquer outro que venha a usar o mesmo par. */
export const HPKE_INFO = Buffer.from("braid.vault.v1");

export const MAX_KEY_VERSION = 999_999;

/** O dado autenticado. Um array JSON nao e ambiguo: `("a:b", "c")` e `("a", "b:c")` dao textos diferentes. */
export function bindingAad(keyVersion: number, { userId, name }: VaultBinding): Buffer {
  return Buffer.from(JSON.stringify([keyVersion, userId, name]));
}

export interface VersionedKey {
  version: number;
  der: Buffer;
}

/** `vN:<DER em base64url>`, ou `undefined`. Quem chama decide o erro, que nao leva o texto recebido. */
export function parseVersionedKey(entry: string): VersionedKey | undefined {
  const match = /^v([1-9]\d{0,5}):([A-Za-z0-9_-]+)$/.exec(entry.trim());
  if (!match?.[1] || !match[2]) return undefined;
  return { version: Number(match[1]), der: Buffer.from(match[2], "base64url") };
}

export const formatVersionedKey = (version: number, der: Buffer): string => `v${version}:${der.toString("base64url")}`;
