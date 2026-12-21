/**
 * O agendamento de chaves da HPKE (RFC 9180, secao 5.1), modo base, para a suite DHKEM(X25519, HKDF-SHA256),
 * HKDF-SHA256, AES-256-GCM. O KEM e o do Node (`crypto.encapsulate`/`decapsulate`) e a cifra tambem; aqui ficam so o
 * `LabeledExtract` e o `LabeledExpand` da RFC, conferidos contra o vetor de teste oficial em `hpke.test.ts`. Nada aqui e
 * um esquema proprio: mudar um rotulo ou a ordem quebra o vetor.
 */
import { createHmac } from "node:crypto";

export const AEAD = "aes-256-gcm";
export const TAG_BYTES = 16;

const VERSION = Buffer.from("HPKE-v1");
// "HPKE" || kem_id 0x0020 || kdf_id 0x0001 || aead_id 0x0002
const SUITE_ID = Buffer.concat([Buffer.from("HPKE"), Buffer.from([0x00, 0x20, 0x00, 0x01, 0x00, 0x02])]);
const MODE_BASE = Buffer.from([0x00]);
const EMPTY = Buffer.alloc(0);

const hmac = (key: Buffer, ...parts: Buffer[]): Buffer => createHmac("sha256", key).update(Buffer.concat(parts)).digest();

const labeledExtract = (salt: Buffer, label: string, ikm: Buffer): Buffer => hmac(salt, VERSION, SUITE_ID, Buffer.from(label), ikm);

/** `LabeledExpand` de ate 32 bytes: um bloco so do HKDF-Expand (o contador 0x01 no fim). */
function labeledExpand(prk: Buffer, label: string, info: Buffer, length: number): Buffer {
  const lengthBytes = Buffer.from([0x00, length]);
  return hmac(prk, lengthBytes, VERSION, SUITE_ID, Buffer.from(label), info, Buffer.from([0x01])).subarray(0, length);
}

/** A chave e o nonce da primeira (e unica) mensagem de um encapsulamento. */
export function keySchedule(sharedSecret: Buffer, info: Buffer): { key: Buffer; nonce: Buffer } {
  const context = Buffer.concat([MODE_BASE, labeledExtract(EMPTY, "psk_id_hash", EMPTY), labeledExtract(EMPTY, "info_hash", info)]);
  const secret = labeledExtract(sharedSecret, "secret", EMPTY);
  return {
    key: labeledExpand(secret, "key", context, 32),
    nonce: labeledExpand(secret, "base_nonce", context, 12),
  };
}
