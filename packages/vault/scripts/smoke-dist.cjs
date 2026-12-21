#!/usr/bin/env node
/**
 * Teste de fumaca do pacote construido: o vitest resolve do fonte e esconde o que so quebra no `node` de verdade (o
 * repositorio e CommonJS). Carrega as entradas pelo mapa `exports` e faz a ida e volta.
 */
const assert = require("node:assert/strict");

const { generateVaultKeyPair } = require("@repo/vault/keygen");
const { loadVaultKeyring, openSecret, VaultOpenError } = require("@repo/vault/open");
const { loadVaultPublicKey, sealSecret } = require("@repo/vault/seal");

const pair = generateVaultKeyPair(1);
const binding = { userId: "smoke", name: "openai" };
const sealed = sealSecret(loadVaultPublicKey(pair.publicKey), binding, "valor-de-fumaca");
const keyring = loadVaultKeyring(pair.privateKey);

assert.equal(openSecret(keyring, binding, sealed), "valor-de-fumaca");
assert.throws(() => openSecret(keyring, { ...binding, userId: "outra" }, sealed), VaultOpenError);
console.log("vault dist smoke ok");
