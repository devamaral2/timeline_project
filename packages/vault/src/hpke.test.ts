import { createPrivateKey } from "node:crypto";
import { describe, expect, test } from "vitest";
import { hpkeOpen } from "./hpke-open";
import { keySchedule } from "./hpke-schedule";

/**
 * Vetor oficial da RFC 9180 (cfrg/draft-irtf-cfrg-hpke, test-vectors.json): modo base, kem 0x0020 (X25519), kdf 0x0001
 * (HKDF-SHA256), aead 0x0002 (AES-256-GCM), primeira mensagem. Sao dados publicos de teste.
 */
const vector = {
  info: "4f6465206f6e2061204772656369616e2055726e",
  skRm: "497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d",
  enc: "6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256",
  sharedSecret: "3101c54c3a4f87439eaac080699ed9bbcc726ffe44e860c0424ccb7e3e2ead7b",
  key: "f50b0609186798729ed0564b36ef2ef8044f1f9d05636874d1f46c819c7a669f",
  baseNonce: "151d9929e2449747889bc923",
  aad: "436f756e742d30",
  ct: "e5d84cd531cfb583096e7cfa9641bd3079cf3a91cda813c52deb5f512be9931980a41de125a925cdad859d5b7a",
  pt: "4265617574792069732074727574682c20747275746820626561757479",
};
const hex = (value: string) => Buffer.from(value, "hex");
/** A chave privada crua do vetor no envelope PKCS8 de uma X25519 (RFC 8410). */
const privateKey = createPrivateKey({ key: hex(`302e020100300506032b656e04220420${vector.skRm}`), format: "der", type: "pkcs8" });

describe("HPKE (RFC 9180)", () => {
  test("o agendamento de chaves da o key e o base_nonce do vetor", () => {
    const { key, nonce } = keySchedule(hex(vector.sharedSecret), hex(vector.info));

    expect(key.toString("hex")).toBe(vector.key);
    expect(nonce.toString("hex")).toBe(vector.baseNonce);
  });

  test("abre a mensagem do vetor, com o KEM do Node", () => {
    const opened = hpkeOpen(privateKey, { info: hex(vector.info), aad: hex(vector.aad), enc: hex(vector.enc), ciphertext: hex(vector.ct) });

    expect(opened.toString("hex")).toBe(vector.pt);
  });
});
