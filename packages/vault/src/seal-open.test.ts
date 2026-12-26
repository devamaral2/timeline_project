import { describe, expect, it } from "vitest";
import { VaultOpenError, VaultUnknownVersionError } from "./errors";
import { generateVaultKeyPair } from "./keygen";
import { loadVaultKeyring, openSecret, resealSecret } from "./open";
import { loadVaultPublicKey, sealSecret } from "./seal";

const pair = generateVaultKeyPair(1);
const publicKey = loadVaultPublicKey(pair.publicKey);
const keyring = loadVaultKeyring(pair.privateKey);
const binding = { userId: "user-ana", name: "openrouter" };

describe("cifrar e abrir", () => {
  it("abrir devolve o valor que foi cifrado, e o texto cifrado nao o contem", () => {
    const sealed = sealSecret(publicKey, binding, "sk-or-v1-exemplo-ação-0123456789");

    expect(openSecret(keyring, binding, sealed)).toBe("sk-or-v1-exemplo-ação-0123456789");
    expect(sealed.keyVersion).toBe(1);
    expect(Buffer.from(sealed.ciphertext).toString("latin1")).not.toContain("sk-or-v1");
  });

  it("o mesmo valor cifrado duas vezes da textos diferentes", () => {
    const first = sealSecret(publicKey, binding, "o-mesmo-valor");
    const second = sealSecret(publicKey, binding, "o-mesmo-valor");

    expect(Buffer.from(first.enc).equals(second.enc)).toBe(false);
    expect(Buffer.from(first.ciphertext).equals(second.ciphertext)).toBe(false);
  });
});

/** Inverte um bit de um byte, contado do fim quando negativo. */
const flip = (bytes: Uint8Array, index: number): Buffer => {
  const copy = Buffer.from(bytes);
  copy.writeUInt8(copy.readUInt8((index + copy.length) % copy.length) ^ 1, (index + copy.length) % copy.length);
  return copy;
};

describe("o que nao abre", () => {
  const sealed = sealSecret(publicKey, binding, "valor-da-ana");

  it.each([
    ["de outra pessoa", { userId: "user-bruno", name: "openrouter" }],
    ["com outro nome", { userId: "user-ana", name: "anthropic" }],
    ["com a fronteira entre pessoa e nome deslocada", { userId: "user-ana:openrouter", name: "" }],
  ])("o texto cifrado %s", (_case, other) => {
    expect(() => openSecret(keyring, other, sealed)).toThrow(VaultOpenError);
  });

  it("a versao trocada para outra que o chaveiro tambem tem", () => {
    const second = generateVaultKeyPair(2);
    const both = loadVaultKeyring(`${second.privateKey},${pair.privateKey}`);

    expect(() => openSecret(both, binding, { ...sealed, keyVersion: 2 })).toThrow(VaultOpenError);
  });

  it("a mesma chave privada com o numero de versao trocado", () => {
    const renumbered = loadVaultKeyring(pair.privateKey.replace(/^v1:/, "v2:"));

    expect(() => openSecret(renumbered, binding, { ...sealed, keyVersion: 2 })).toThrow(VaultOpenError);
  });

  it("o texto cifrado para outro par com o mesmo numero de versao", () => {
    const other = loadVaultKeyring(generateVaultKeyPair(1).privateKey);

    expect(() => openSecret(other, binding, sealed)).toThrow(VaultOpenError);
  });

  it.each([
    ["o enc alterado", { ...sealed, enc: flip(sealed.enc, 0) }],
    ["o corpo alterado", { ...sealed, ciphertext: flip(sealed.ciphertext, 0) }],
    ["a etiqueta alterada", { ...sealed, ciphertext: flip(sealed.ciphertext, -1) }],
    ["a etiqueta truncada", { ...sealed, ciphertext: sealed.ciphertext.subarray(0, -12) }],
    ["o texto cifrado vazio", { ...sealed, ciphertext: Buffer.alloc(0) }],
    ["o enc vazio", { ...sealed, enc: Buffer.alloc(0) }],
    ["o enc de ordem baixa", { ...sealed, enc: Buffer.alloc(32) }],
  ])("%s", (_case, tampered) => {
    expect(() => openSecret(keyring, binding, tampered)).toThrow(VaultOpenError);
  });

  it("uma versao que o chaveiro nao tem da o erro proprio, diferente de nao haver chave", () => {
    const attempt = () => openSecret(keyring, binding, { ...sealed, keyVersion: 7 });

    expect(attempt).toThrow(VaultUnknownVersionError);
    expect(attempt).toThrow(expect.objectContaining({ code: "unknown_version", keyVersion: 7 }));
  });
});

describe("a troca do par", () => {
  it("com a atual e a anterior no chaveiro, abre o que foi cifrado para qualquer uma", () => {
    const second = generateVaultKeyPair(2);
    const both = loadVaultKeyring(`${second.privateKey},${pair.privateKey}\n`);
    const old = sealSecret(publicKey, binding, "cifrado-antes");
    const fresh = sealSecret(loadVaultPublicKey(second.publicKey), binding, "cifrado-depois");

    expect(both.currentVersion).toBe(2);
    expect([...both.keys.keys()]).toEqual([2, 1]);
    expect(openSecret(both, binding, old)).toBe("cifrado-antes");
    expect(openSecret(both, binding, fresh)).toBe("cifrado-depois");
  });
});

describe("recifrar para a versao atual", () => {
  const second = generateVaultKeyPair(2);
  const during = loadVaultKeyring(`${second.privateKey},${pair.privateKey}`);
  const after = loadVaultKeyring(second.privateKey);
  const sealed = sealSecret(publicKey, binding, "valor-da-ana");

  it("o que era da versao anterior passa a abrir so com o par atual", () => {
    const resealed = resealSecret(during, binding, sealed);

    expect(resealed.keyVersion).toBe(2);
    expect(openSecret(after, binding, resealed)).toBe("valor-da-ana");
    expect(Buffer.from(resealed.ciphertext).equals(Buffer.from(sealed.ciphertext))).toBe(false);
  });

  it("continua ligado a pessoa e ao nome", () => {
    const resealed = resealSecret(during, binding, sealed);

    expect(() => openSecret(after, { userId: "user-bruno", name: "openrouter" }, resealed)).toThrow(VaultOpenError);
    expect(() => openSecret(after, { userId: "user-ana", name: "anthropic" }, resealed)).toThrow(VaultOpenError);
  });

  it("com outra pessoa nao recifra, e sem a versao da linha diz qual falta", () => {
    expect(() => resealSecret(during, { userId: "user-bruno", name: "openrouter" }, sealed)).toThrow(VaultOpenError);
    expect(() => resealSecret(after, binding, sealed)).toThrow(VaultUnknownVersionError);
  });
});
