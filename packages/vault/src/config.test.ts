import { generateKeyPairSync } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, test } from "vitest";
import { VaultConfigError, VaultNotConfiguredError } from "./errors";
import { generateVaultKeyPair } from "./keygen";
import { loadVaultKeyring, openSecret } from "./open";
import { loadVaultPublicKey, sealSecret } from "./seal";

const pair = generateVaultKeyPair(1);
const other = generateVaultKeyPair(2);
const third = generateVaultKeyPair(3);
const rsa = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "der" },
});
const ed = generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "der" },
});

describe("as variaveis do par", () => {
  test.each([undefined, "", "  \n"])("vazia (%j) e vault nao configurado", (value) => {
    expect(() => loadVaultPublicKey(value)).toThrow(VaultNotConfiguredError);
    expect(() => loadVaultKeyring(value)).toThrow(VaultNotConfiguredError);
  });

  test.each([
    ["sem a versao", pair.publicKey.slice("v1:".length)],
    ["com a versao zero", pair.publicKey.replace("v1:", "v0:")],
    ["com duas chaves", `${pair.publicKey},${other.publicKey}`],
    ["com a chave privada no lugar da publica", pair.privateKey],
    ["com uma chave RSA", `v1:${rsa.publicKey.toString("base64url")}`],
    ["com uma chave Ed25519", `v1:${ed.publicKey.toString("base64url")}`],
    ["com lixo", "v1:nao-e-uma-chave"],
  ])("VAULT_PUBLIC_KEY %s e recusada", (_case, value) => {
    expect(() => loadVaultPublicKey(value)).toThrow(VaultConfigError);
  });

  test.each([
    ["sem a versao", pair.privateKey.slice("v1:".length)],
    ["com a chave publica no lugar da privada", pair.publicKey],
    ["com uma chave RSA", `v1:${rsa.privateKey.toString("base64url")}`],
    ["com uma chave Ed25519", `v1:${ed.privateKey.toString("base64url")}`],
    ["com a mesma versao duas vezes", `${pair.privateKey},${pair.privateKey}`],
    ["com tres versoes", `${third.privateKey},${other.privateKey},${pair.privateKey}`],
    ["com uma virgula sobrando", `${pair.privateKey},`],
  ])("VAULT_PRIVATE_KEY %s e recusada", (_case, value) => {
    expect(() => loadVaultKeyring(value)).toThrow(VaultConfigError);
  });
});

/** Tudo o que um log ou uma tela poderia tirar de um erro. */
function everything(error: unknown): string {
  const stack = error instanceof Error ? `${error.message}\n${error.stack}` : "";
  return [String(error), stack, inspect(error, { depth: 10, showHidden: true }), JSON.stringify(error)].join("\n");
}

function errorOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("era para falhar");
}

describe("nenhum erro traz o valor, a chave privada ou o texto aberto", () => {
  const secret = "SENTINELA-valor-aberto-0123456789";
  const privateText = pair.privateKey.slice("v1:".length);

  test.each([
    ["privada com a versao errada", `v0:${privateText}`],
    ["privada colada duas vezes", `${pair.privateKey},${pair.privateKey}`],
    ["privada sem a versao", privateText],
    ["privada no lugar da versao", `${privateText}:v1`],
  ])("%s", (_case, value) => {
    expect(everything(errorOf(() => loadVaultKeyring(value)))).not.toContain(privateText);
    expect(everything(errorOf(() => loadVaultPublicKey(value)))).not.toContain(privateText);
  });

  test("abrir o que nao abre nao traz o valor nem a chave", () => {
    const sealed = sealSecret(loadVaultPublicKey(pair.publicKey), { userId: "a", name: "exa" }, secret);
    const keyring = loadVaultKeyring(pair.privateKey);

    const text = everything(errorOf(() => openSecret(keyring, { userId: "b", name: "exa" }, sealed)));

    expect(text).not.toContain(secret);
    expect(text).not.toContain(privateText);
    expect(text).not.toContain("cause");
  });

  test("o chaveiro nao mostra a chave quando inspecionado", () => {
    const keyring = loadVaultKeyring(pair.privateKey);
    const shown = `${inspect(keyring, { depth: 10, showHidden: true })}\n${JSON.stringify(keyring)}`;

    expect(shown).not.toContain(privateText);
  });
});
