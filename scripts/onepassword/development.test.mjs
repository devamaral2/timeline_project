// Desenvolvimento com um Environment e um par de acesso por servico (#457), e sem o Environment antigo (#461): o que o carregador
// entrega, o que ele recusa e o que ele diz. Sem SDK: um duble por Environment, cada um lido so com o proprio token.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { accessNames, accessPrefix } from "./access.mjs";
import { inspectOnePasswordEnvironment, loadOnePasswordEnvironment, resolveOnePasswordSecret } from "./loader.mjs";

const LEGACY = { OP_SERVICE_ACCOUNT_TOKEN: "token-antigo-xyz", OP_ENVIRONMENT_ID: "id-antigo-xyz" };
const AUTH = { AUTH_OP_SERVICE_ACCOUNT_TOKEN: "token-auth-xyz", AUTH_OP_ENVIRONMENT_ID: "id-auth-xyz" };
const API = { API_OP_SERVICE_ACCOUNT_TOKEN: "token-api-xyz", API_OP_ENVIRONMENT_ID: "id-api-xyz" };
const WORKER = { WORKER_OP_SERVICE_ACCOUNT_TOKEN: "token-worker-xyz", WORKER_OP_ENVIRONMENT_ID: "id-worker-xyz" };

const AUTH_VALUES = { AUTH_KEY_ENCRYPTION_KEY: "kek-nova", ADMIN_PASSWORD: "senha-nova" };
const API_VALUES = { VAULT_PUBLIC_KEY: "v1:publica-nova" };
const WORKER_VALUES = { VAULT_PRIVATE_KEY: "vault-nova", FREE_MODEL_API_KEY: "free-nova", FREE_MODEL: "modelo", FREE_VISION_MODEL: "modelo-com-visao", FREE_REQUEST_LIMIT: "20" };

/** Os Environments de mentira: cada token abre so o proprio, como uma Service Account de leitura de um Environment. */
function onePassword({ auth = AUTH_VALUES, api = API_VALUES, worker = WORKER_VALUES } = {}) {
  const environments = {
    "token-auth-xyz": ["id-auth-xyz", auth],
    "token-api-xyz": ["id-api-xyz", api],
    "token-worker-xyz": ["id-worker-xyz", worker],
  };
  const reads = [];
  return {
    reads,
    createClient: async (token) => ({
      environments: {
        listSecrets: async (environmentId) => {
          const [id, values] = environments[token] ?? [];
          if (id !== environmentId) throw new Error(`sem acesso a ${environmentId} com ${token}`);
          reads.push(environmentId);
          return Object.entries(values).map(([name, value]) => ({ name, value, concealed: true }));
        },
      },
    }),
  };
}

const load = (source, environments, localOverrides = {}) =>
  loadOnePasswordEnvironment(source, { createClient: onePassword(environments).createClient, localOverrides });

/** Um par do vault no formato das variaveis. */
function vaultPair(version) {
  const { publicKey, privateKey } = generateKeyPairSync("x25519", { publicKeyEncoding: { type: "spki", format: "der" }, privateKeyEncoding: { type: "pkcs8", format: "der" } });
  return { publicKey: `v${version}:${publicKey.toString("base64url")}`, privateKey: `v${version}:${privateKey.toString("base64url")}` };
}

const NEVER_PRINTED = /-xyz|kek-|senha-|vault-nova|free-/;

test("o prefixo do par de acesso sai do nome do Environment, e vale para qualquer outro", () => {
  assert.equal(accessPrefix("auth_dev"), "AUTH");
  assert.equal(accessPrefix("worker_dev"), "WORKER");
  assert.equal(accessPrefix("transcriber_prod"), "TRANSCRIBER");
  assert.equal(accessPrefix("pipeline_prod"), "PIPELINE");
  assert.deepEqual(accessNames("PIPELINE"), { token: "PIPELINE_OP_SERVICE_ACCOUNT_TOKEN", environmentId: "PIPELINE_OP_ENVIRONMENT_ID" });
});

test("com os tres pares, cada Environment e lido com o proprio token e entrega so a propria lista", async () => {
  const fake = onePassword({
    auth: { ...AUTH_VALUES, VAULT_PRIVATE_KEY: "vault-no-lugar-errado", OPENROUTER_API_KEY: "fora-da-lista", BRAID_OWNER_ACCESS_KEY: "bak_do-environment" },
    worker: { ...WORKER_VALUES, AUTH_KEY_ENCRYPTION_KEY: "kek-no-lugar-errado", DESCONHECIDA: "nada" },
  });

  const { env } = await loadOnePasswordEnvironment({ ...AUTH, ...API, ...WORKER }, { createClient: fake.createClient, localOverrides: {} });

  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-nova");
  assert.equal(env.ADMIN_PASSWORD, "senha-nova");
  assert.equal(env.VAULT_PRIVATE_KEY, "vault-nova");
  assert.equal(env.FREE_REQUEST_LIMIT, "20");
  assert.equal(env.OPENROUTER_API_KEY, undefined);
  assert.equal(env.BRAID_OWNER_ACCESS_KEY, undefined, "a chave do dono da maquina nao e do 1Password: vem do .env.local");
  assert.equal(env.DESCONHECIDA, undefined);
  assert.equal(env.VAULT_PUBLIC_KEY, "v1:publica-nova");
  assert.deepEqual(fake.reads.sort(), ["id-api-xyz", "id-auth-xyz", "id-worker-xyz"]);
});

test("o par antigo nao e mais aceito: sozinho nao abre nada, e a mensagem aponta os pares novos", async () => {
  const fake = onePassword();
  await assert.rejects(
    loadOnePasswordEnvironment(LEGACY, { createClient: fake.createClient, localOverrides: {} }),
    (cause) => {
      for (const name of ["AUTH_OP_SERVICE_ACCOUNT_TOKEN", "AUTH_OP_ENVIRONMENT_ID", "API_OP_SERVICE_ACCOUNT_TOKEN", "API_OP_ENVIRONMENT_ID", "WORKER_OP_SERVICE_ACCOUNT_TOKEN", "WORKER_OP_ENVIRONMENT_ID"]) {
        assert.ok(cause.message.includes(name), name);
      }
      assert.match(cause.message, /par antigo \(OP_SERVICE_ACCOUNT_TOKEN, OP_ENVIRONMENT_ID\) não vale mais/);
      assert.doesNotMatch(cause.message, NEVER_PRINTED);
      return true;
    },
  );
  assert.deepEqual(fake.reads, [], "nenhum Environment foi lido");
});

test("com os pares novos, o par antigo no ambiente e ignorado: nada e lido com ele", async () => {
  const fake = onePassword();
  const { env } = await loadOnePasswordEnvironment({ ...LEGACY, ...AUTH, ...API, ...WORKER }, { createClient: fake.createClient, localOverrides: {} });
  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-nova");
  assert.deepEqual(fake.reads.sort(), ["id-api-xyz", "id-auth-xyz", "id-worker-xyz"]);
});

test("sem os pares da API e do worker o app sobe e avisa o que cada um fica sem, so por nome", async () => {
  const { env, warnings } = await load(AUTH);

  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-nova");
  assert.equal(env.VAULT_PRIVATE_KEY, undefined);
  const text = warnings.join("\n");
  assert.match(text, /par de worker_dev \(WORKER_OP_SERVICE_ACCOUNT_TOKEN, WORKER_OP_ENVIRONMENT_ID\) não está definido/);
  assert.match(text, /par de api_dev \(API_OP_SERVICE_ACCOUNT_TOKEN, API_OP_ENVIRONMENT_ID\) não está definido/);
  assert.match(text, /a API sobe sem VAULT_PUBLIC_KEY \(faltam em api_dev\)/);
  assert.match(text, /o worker sobe sem VAULT_PRIVATE_KEY, FREE_MODEL_API_KEY, FREE_MODEL, FREE_VISION_MODEL, FREE_REQUEST_LIMIT/);
  assert.doesNotMatch(text, NEVER_PRINTED);
});

test("sem a chave do vault ou as FREE_*, ou sem a publica, o carregador entrega o resto e avisa o nome e o Environment", async () => {
  const { env, warnings } = await load({ ...AUTH, ...API, ...WORKER }, { api: {}, worker: { FREE_MODEL: "modelo", FREE_VISION_MODEL: "modelo-com-visao" } });

  assert.equal(env.VAULT_PRIVATE_KEY, undefined);
  const warning = warnings.find((line) => line.includes("o worker sobe sem"));
  assert.match(warning, /VAULT_PRIVATE_KEY, FREE_MODEL_API_KEY, FREE_REQUEST_LIMIT/);
  assert.match(warning, /worker_dev/);
  assert.match(warnings.join("\n"), /a API sobe sem VAULT_PUBLIC_KEY \(faltam em api_dev\)/);
});

test("sem a publica do vault, ela sai da privada do worker; a definida nunca e trocada", async () => {
  const pair = vaultPair(3);
  const worker = { ...WORKER_VALUES, VAULT_PRIVATE_KEY: `${pair.privateKey},${vaultPair(2).privateKey}` };
  const { env, warnings } = await load({ ...AUTH, ...WORKER }, { worker });
  assert.equal(env.VAULT_PUBLIC_KEY, pair.publicKey);
  assert.doesNotMatch(warnings.join("\n"), /a API sobe sem VAULT_PUBLIC_KEY/);

  const both = await load({ ...AUTH, ...API, ...WORKER }, { worker });
  assert.equal(both.env.VAULT_PUBLIC_KEY, API_VALUES.VAULT_PUBLIC_KEY);
});

test("o que falta e dito por variavel e Environment, sem valor nem id", async () => {
  await assert.rejects(load({ ...AUTH, ...API, ...WORKER }, { auth: {} }), (cause) => {
    assert.match(cause.message, /ADMIN_PASSWORD: falta no Environment auth_dev/);
    assert.match(cause.message, /AUTH_KEY_ENCRYPTION_KEY: falta no Environment auth_dev/);
    assert.doesNotMatch(cause.message, NEVER_PRINTED);
    return true;
  });
});

test("um par pela metade diz qual metade falta", async () => {
  for (const [source, missing] of [
    [{ AUTH_OP_SERVICE_ACCOUNT_TOKEN: "token-auth-xyz" }, "AUTH_OP_ENVIRONMENT_ID"],
    [{ ...AUTH, WORKER_OP_ENVIRONMENT_ID: "id-worker-xyz" }, "WORKER_OP_SERVICE_ACCOUNT_TOKEN"],
  ]) {
    await assert.rejects(load(source), (cause) => {
      assert.deepEqual(cause.missing, [missing]);
      assert.match(cause.message, new RegExp(`${missing} não está definido`));
      assert.doesNotMatch(cause.message, NEVER_PRINTED);
      return true;
    });
  }
});

test("so o par do worker nao basta: o do auth e obrigatorio e a mensagem o nomeia", async () => {
  await assert.rejects(load(WORKER), (cause) => {
    assert.match(cause.message, /par de acesso de auth_dev não está definido/);
    assert.ok(cause.message.includes("AUTH_OP_SERVICE_ACCOUNT_TOKEN"));
    return true;
  });
});

test("o erro do 1Password nao leva o id nem o token, mesmo que o SDK os repita", async () => {
  await assert.rejects(load({ AUTH_OP_SERVICE_ACCOUNT_TOKEN: "token-worker-xyz", AUTH_OP_ENVIRONMENT_ID: "id-auth-xyz" }), (cause) => {
    assert.match(cause.message, /não foi possível ler o Environment auth_dev/);
    assert.doesNotMatch(cause.message, /-xyz/);
    return true;
  });
});

test("o relatorio do secrets:check separa por Environment o que resolveu e o que falta, so por nome", async () => {
  const { report, missing } = await inspectOnePasswordEnvironment(AUTH, {
    createClient: onePassword({ auth: { ADMIN_PASSWORD: "senha-nova" } }).createClient,
    localOverrides: {},
  });
  const of = Object.fromEntries(report.map((entry) => [entry.name, entry]));

  assert.deepEqual(of.auth_dev.resolved, ["ADMIN_PASSWORD"]);
  assert.deepEqual(of.auth_dev.missing, ["AUTH_KEY_ENCRYPTION_KEY"]);
  assert.equal(of.worker_dev.configured, false);
  assert.deepEqual(Object.keys(of).sort(), ["api_dev", "auth_dev", "worker_dev"], "nenhum Environment antigo no relatorio");
  assert.deepEqual(missing, ["AUTH_KEY_ENCRYPTION_KEY"]);
  assert.doesNotMatch(JSON.stringify(report), NEVER_PRINTED);
});

test("secrets:check-one acha a variavel no Environment novo, e so as da lista", async () => {
  assert.equal(await resolveOnePasswordSecret("ADMIN_PASSWORD", AUTH, { createClient: onePassword().createClient }), "senha-nova");
  await assert.rejects(resolveOnePasswordSecret("OPENROUTER_API_KEY", AUTH, { createClient: onePassword().createClient }), /não está em nenhum Environment da lista/);
});

test("um scope que nao e do transcritor nem do pipeline nao existe mais: os contratos do cluster saem do Secret, nao do 1Password", async () => {
  for (const scope of ["auth-runtime", "api-runtime", "worker-runtime", "mcp-runtime"]) {
    await assert.rejects(
      loadOnePasswordEnvironment({ ...AUTH, ...API, ...WORKER, ONEPASSWORD_SCOPE: scope }, { createClient: onePassword().createClient, localOverrides: {} }),
      /scope desconhecido/,
      scope,
    );
  }
});
