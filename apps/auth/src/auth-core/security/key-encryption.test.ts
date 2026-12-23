import { describe, expect, it } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, readKeyEncryptionKey } from "./key-encryption";

const key = randomBytes(32);

/** O texto cifrado com um dos campos trocado. */
const withPart = (encrypted: string, index: number, change: (part: Buffer) => Buffer) => {
  const parts = encrypted.split(".");
  parts[index] = change(Buffer.from(parts[index] as string, "base64url")).toString("base64url");
  return parts.join(".");
};

describe("key-encryption", () => {
  it("devolve o texto original", () => {
    const encrypted = encryptSecret("-----BEGIN PRIVATE KEY-----", key, "kid-1");

    expect(decryptSecret(encrypted, key, "kid-1")).toBe("-----BEGIN PRIVATE KEY-----");
  });

  it("gera cifras diferentes para o mesmo texto", () => {
    expect(encryptSecret("igual", key, "kid-1")).not.toBe(encryptSecret("igual", key, "kid-1"));
  });

  // Quem escreve no banco nao troca a chave privada de um `kid` pela de outro.
  it("o texto cifrado de uma chave nao abre no lugar de outra", () => {
    const encrypted = encryptSecret("segredo", key, "kid-1");

    expect(() => decryptSecret(encrypted, key, "kid-2")).toThrow();
  });

  // GCM autentica: mexer num byte do ciphertext derruba a decifragem em vez de
  // devolver bytes corrompidos.
  it("recusa ciphertext adulterado", () => {
    const tampered = withPart(encryptSecret("segredo", key, "kid-1"), 3, (ciphertext) => {
      ciphertext[0] = (ciphertext[0] as number) ^ 0xff;
      return ciphertext;
    });

    expect(() => decryptSecret(tampered, key, "kid-1")).toThrow();
  });

  // O comeco de uma marca valida e aceito pelo GCM quando o tamanho nao e exigido: quanto menor, mais facil forjar.
  it.each([4, 8, 12, 15])("recusa a marca cortada em %i bytes", (bytes) => {
    const cut = withPart(encryptSecret("segredo", key, "kid-1"), 2, (tag) => tag.subarray(0, bytes));

    expect(() => decryptSecret(cut, key, "kid-1")).toThrow();
  });

  it("nao le o formato sem identificador, que so a recifragem da subida conhece", () => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update("segredo", "utf8"), cipher.final()]);
    const legacy = [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");

    expect(() => decryptSecret(legacy, key, "kid-1")).toThrow(/Malformed/);
  });

  it("recusa a chave errada", () => {
    const encrypted = encryptSecret("segredo", key, "kid-1");

    expect(() => decryptSecret(encrypted, randomBytes(32), "kid-1")).toThrow();
  });

  it("exige KEK de 32 bytes", () => {
    expect(() => readKeyEncryptionKey(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
    expect(readKeyEncryptionKey(key.toString("base64"))).toHaveLength(32);
  });
});
