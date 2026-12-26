// Roda o `vault:setup` de verdade com um `op` de mentira (testing/stubs.mjs). A privada so pode existir no cofre de mentira.
import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, test } from "node:test";
import { createLab } from "./testing/lab.mjs";

const EMPTY = { api_dev: {}, worker_dev: {}, api_prod: {}, worker_prod: {} };

let lab;
let privates = [];
const start = (environments = EMPTY) => {
  lab = createLab(structuredClone(environments));
};
afterEach(() => {
  for (const environment of ["worker_dev", "worker_prod"]) {
    const value = lab.environment(environment)?.VAULT_PRIVATE_KEY;
    if (value) privates.push(...value.split(",").map((entry) => entry.slice(3)).filter((der) => der.length > 20));
  }
  for (const secret of privates) assert.deepEqual(lab.leaks(secret), []);
  privates = [];
  lab.close();
});

/** A publica que sai da privada guardada, para conferir o par sem repetir o codigo do script. */
const publicOf = (entry) => {
  const [version, der] = entry.split(":");
  const key = createPrivateKey({ key: Buffer.from(der, "base64url"), format: "der", type: "pkcs8" });
  return `${version}:${createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64url")}`;
};
const privateKey = (version) =>
  `v${version}:${generateKeyPairSync("x25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url")}`;
const assertPair = (target) =>
  assert.equal(lab.environment(`api_${target}`).VAULT_PUBLIC_KEY, publicOf(lab.environment(`worker_${target}`).VAULT_PRIVATE_KEY.split(",")[0]));

describe("vault:setup", () => {
  test("sem argumento, cria um par por ambiente, a privada no worker e a publica na API", () => {
    start();
    const run = lab.vaultSetup();

    assert.equal(run.status, 0, run.all);
    assertPair("dev");
    assertPair("prod");
    assert.notEqual(lab.environment("worker_dev").VAULT_PRIVATE_KEY, lab.environment("worker_prod").VAULT_PRIVATE_KEY);
    assert.equal(lab.environment("api_prod").VAULT_PRIVATE_KEY, undefined);
    assert.equal(lab.environment("worker_prod").VAULT_PUBLIC_KEY, undefined);
  });

  test("um ambiente pedido nao toca no outro", () => {
    start({ api_dev: {}, worker_dev: {} });
    const run = lab.vaultSetup("dev");

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(run.writes, ["create VAULT_PRIVATE_KEY worker_dev", "create VAULT_PUBLIC_KEY api_dev"]);
  });

  test("repetir nao grava nada", () => {
    start();
    lab.vaultSetup();
    const run = lab.vaultSetup();

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(run.writes, []);
  });

  test("a privada que ja existe fica, e dela sai a publica que falta ou nao combina", () => {
    const stored = privateKey(1);
    start({ ...EMPTY, worker_dev: { VAULT_PRIVATE_KEY: stored }, worker_prod: { VAULT_PRIVATE_KEY: privateKey(3) }, api_prod: { VAULT_PUBLIC_KEY: "v1:antiga" } });
    const run = lab.vaultSetup();

    assert.equal(run.status, 0, run.all);
    assert.equal(lab.environment("worker_dev").VAULT_PRIVATE_KEY, stored);
    assert.deepEqual(run.writes, ["create VAULT_PUBLIC_KEY api_dev", "edit VAULT_PUBLIC_KEY api_prod"]);
    assertPair("dev");
    assertPair("prod");
  });

  test("um valor vazio conta como ausente e e preenchido", () => {
    start({ api_dev: { VAULT_PUBLIC_KEY: "" }, worker_dev: { VAULT_PRIVATE_KEY: "" } });
    const run = lab.vaultSetup("dev");

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(run.writes, ["edit VAULT_PRIVATE_KEY worker_dev", "edit VAULT_PUBLIC_KEY api_dev"]);
    assertPair("dev");
  });

  test("com uma troca do par em curso, a publica nao muda", () => {
    start({ api_dev: { VAULT_PUBLIC_KEY: "v1:anterior" }, worker_dev: { VAULT_PRIVATE_KEY: `${privateKey(2)},${privateKey(1)}` } });
    const run = lab.vaultSetup("dev");

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(run.writes, []);
    assert.match(run.stdout, /troca em curso/);
  });

  test("com um Environment faltando ou uma privada ilegivel, nada e gravado", () => {
    for (const environments of [
      { api_dev: {}, worker_dev: {}, worker_prod: {} },
      { ...EMPTY, worker_prod: { VAULT_PRIVATE_KEY: "colei outra coisa" } },
    ]) {
      start(environments);
      const run = lab.vaultSetup();

      assert.equal(run.status, 1, run.all);
      assert.deepEqual(run.writes, []);
      lab.close();
    }
    start();
  });

  test("uma gravacao que falha nao mostra o valor, e repetir completa o par", () => {
    start({ api_dev: {}, worker_dev: {} });
    lab.failWrite("VAULT_PUBLIC_KEY");
    const failed = lab.vaultSetup("dev");
    assert.equal(failed.status, 1, failed.all);
    assert.match(failed.stderr, /VAULT_PUBLIC_KEY no api_dev/);

    lab.failWrite("VAULT_PRIVATE_KEY");
    const run = lab.vaultSetup("dev");
    assert.equal(run.status, 0, run.all);
    assertPair("dev");
  });
});
