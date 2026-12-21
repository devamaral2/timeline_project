/** Abrir uma mensagem da HPKE (RFC 9180, `SingleShotOpen`). So a entrada de abrir importa este arquivo. */
import { createDecipheriv, decapsulate, type KeyObject } from "node:crypto";
import { AEAD, keySchedule, TAG_BYTES } from "./hpke-schedule";

export interface HpkeMessage {
  info: Buffer;
  aad: Buffer;
  enc: Uint8Array;
  ciphertext: Uint8Array;
}

export function hpkeOpen(privateKey: KeyObject, { info, aad, enc, ciphertext }: HpkeMessage): Buffer {
  const { key, nonce } = keySchedule(decapsulate(privateKey, enc), info);
  const sealed = Buffer.from(ciphertext);
  // Sem o tamanho fixo, o Node aceitaria uma etiqueta truncada.
  const decipher = createDecipheriv(AEAD, key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.subarray(-TAG_BYTES));
  return Buffer.concat([decipher.update(sealed.subarray(0, -TAG_BYTES)), decipher.final()]);
}
