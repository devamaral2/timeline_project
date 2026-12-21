// Desenvolvimento com um Environment e um par de acesso por servico (#457): o que o carregador entrega, o que ele recusa e o que
// ele diz. Sem SDK: um dublê por Environment, cada um lido so com o proprio token.
import test from "node:test";
import assert from "node:assert/strict";
import { accessNames, accessPrefix } from "./access.mjs";
import {
  inspectOnePasswordEnvironment, loadOnePasswordEnvironment, readServiceEnvironment, resolveOnePasswordSecret,
} from "./loader.mjs";

const LEGACY = { OP_SERVICE_ACCOUNT_TOKEN: "token-antigo-xyz", OP_ENVIRONMENT_ID: "id-antigo-xyz" };
const AUTH = { AUTH_OP_SERVICE_ACCOUNT_TOKEN: "token-auth-xyz", AUTH_OP_ENVIRONMENT_ID: "id-auth-xyz" };
const WORKER = { WORKER_OP_SERVICE_ACCOUNT_TOKEN: "token-worker-xyz", WORKER_OP_ENVIRONMENT_ID: "id-worker-xyz" };

const OLD_VALUES = {
  AUTH_KEY_ENCRYPTION_KEY: "kek-antiga", ADMIN_PASSWORD: "senha-antiga", MCP_OWNER_USER_ID: "dono",
  FREE_MODEL_API_KEY: "free-antiga",
};
const AUTH_VALUES = { AUTH_KEY_ENCRYPTION_KEY: "kek-nova", ADMIN_PASSWORD: "senha-nova" };
const WORKER_VALUES = { VAULT_PRIVATE_KEY: "vault-nova", FREE_MODEL_API_KEY: "free-nova", FREE_MODEL: "modelo", FREE_REQUEST_LIMIT: "20" };

/** Os tres Environments de mentira: cada token abre so o proprio, como uma Service Account de leitura de um Environment. */
function onePassword({ old = OLD_VALUES, auth = AUTH_VALUES, worker = WORKER_VALUES } = {}) {
  const environments = {
    "token-antigo-xyz": ["id-antigo-xyz", old],
    "token-auth-xyz": ["id-auth-xyz", auth],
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

const NEVER_PRINTED = /-xyz|kek-|senha-|vault-nova|free-/;

test("o prefixo do par de acesso sai do nome do Environment, e vale para qualquer outro", () => {
  assert.equal(accessPrefix("auth_dev"), "AUTH");
  assert.equal(accessPrefix("worker_dev"), "WORKER");
  assert.equal(accessPrefix("transcriber_prod"), "TRANSCRIBER");
  assert.equal(accessPrefix("pipeline_prod"), "PIPELINE");
  assert.deepEqual(accessNames("PIPELINE"), { token: "PIPELINE_OP_SERVICE_ACCOUNT_TOKEN", environmentId: "PIPELINE_OP_ENVIRONMENT_ID" });
  assert.deepEqual(accessNames(), { token: "OP_SERVICE_ACCOUNT_TOKEN", environmentId: "OP_ENVIRONMENT_ID" });
});

test("o transcritor e o pipeline leem o proprio Environment com o proprio par, sem mudar o carregador", async () => {
  const createClient = async (token) => ({
    environments: {
      listSecrets: async () => [
        { name: "TRANSCRIBER_DEVICE_KEY", value: `de-${token}`, concealed: true },
        { name: "ADMIN_PASSWORD", value: "de-outro-servico", concealed: true },
      ],
    },
  });
  const source = { TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN: "t", TRANSCRIBER_OP_ENVIRONMENT_ID: "i" };

  const values = await readServiceEnvironment("transcriber_prod", source, { createClient });
  assert.deepEqual([...values], [["TRANSCRIBER_DEVICE_KEY", "de-t"]]);
  assert.equal(await readServiceEnvironment("pipeline_prod", source, { createClient }), null);
});

test("com os dois pares, cada Environment e lido com o proprio token e entrega so a propria lista", async () => {
  const fake = onePassword({
    auth: { ...AUTH_VALUES, VAULT_PRIVATE_KEY: "vault-no-lugar-errado", OPENROUTER_API_KEY: "fora-da-lista" },
    worker: { ...WORKER_VALUES, AUTH_KEY_ENCRYPTION_KEY: "kek-no-lugar-errado", DESCONHECIDA: "nada" },
    old: { MCP_OWNER_USER_ID: "dono", OPENROUTER_API_KEY: "openrouter" },
  });

  const { env } = await loadOnePasswordEnvironment({ ...LEGACY, ...AUTH, ...WORKER }, { createClient: fake.createClient, localOverrides: {} });

  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-nova");
  assert.equal(env.ADMIN_PASSWORD, "senha-nova");
  assert.equal(env.VAULT_PRIVATE_KEY, "vault-nova");
  assert.equal(env.FREE_REQUEST_LIMIT, "20");
  assert.equal(env.MCP_OWNER_USER_ID, "dono");
  assert.equal(env.OPENROUTER_API_KEY, undefined, "chave de provedor no Environment antigo nao entra mais (#487)");
  assert.equal(env.DESCONHECIDA, undefined);
  assert.deepEqual(fake.reads.sort(), ["id-antigo-xyz", "id-auth-xyz", "id-worker-xyz"]);
});

test("o par antigo fica so com o que sai nas outras specs: o valor do Environment novo vence, e o que falta nele nao volta do antigo", async () => {
  const { env } = await load({ ...LEGACY, ...AUTH, ...WORKER });
  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-nova");
  assert.equal(env.FREE_MODEL_API_KEY, "free-nova");
  assert.equal(env.MCP_OWNER_USER_ID, "dono");

  const { env: without } = await load({ ...LEGACY, ...WORKER }, { worker: {} });
  assert.equal(without.FREE_MODEL_API_KEY, undefined);
  await assert.rejects(load({ ...LEGACY, ...AUTH }, { auth: { ADMIN_PASSWORD: "senha-nova" } }), /AUTH_KEY_ENCRYPTION_KEY: falta no Environment auth_dev/);
});

test("quem ainda nao criou os Environments novos sobe com o par antigo, e e avisado do par que falta", async () => {
  const { env, warnings } = await load(LEGACY);

  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-antiga");
  assert.equal(env.ADMIN_PASSWORD, "senha-antiga");
  assert.match(warnings.join("\n"), /auth_dev.*AUTH_OP_SERVICE_ACCOUNT_TOKEN.*AUTH_OP_ENVIRONMENT_ID/);
  assert.match(warnings.join("\n"), /worker_dev.*WORKER_OP_SERVICE_ACCOUNT_TOKEN/);
  assert.doesNotMatch(warnings.join("\n"), NEVER_PRINTED);
});

test("com um Environment novo so, o outro servico continua no antigo", async () => {
  const { env } = await load({ ...LEGACY, ...AUTH });
  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-nova");
  assert.equal(env.FREE_MODEL_API_KEY, "free-antiga");
});

test("sem a chave do vault ou as FREE_*, o carregador entrega o resto e avisa o nome e o Environment", async () => {
  const { env, warnings } = await load({ ...LEGACY, ...AUTH, ...WORKER }, { worker: { FREE_MODEL: "modelo" } });

  assert.equal(env.VAULT_PRIVATE_KEY, undefined);
  const warning = warnings.find((line) => line.includes("o worker sobe sem"));
  assert.match(warning, /VAULT_PRIVATE_KEY, FREE_MODEL_API_KEY, FREE_REQUEST_LIMIT/);
  assert.match(warning, /worker_dev/);
});

test("o que falta e dito por variavel e Environment, sem valor nem id", async () => {
  const failing = [
    [{ ...LEGACY, ...AUTH, ...WORKER }, { auth: {} }, [/ADMIN_PASSWORD: falta no Environment auth_dev/]],
    [LEGACY, { old: { ADMIN_PASSWORD: "senha-antiga" } }, [
      /AUTH_KEY_ENCRYPTION_KEY: falta no Environment antigo/, /AUTH_OP_ENVIRONMENT_ID/,
    ]],
  ];
  for (const [source, environments, patterns] of failing) {
    await assert.rejects(load(source, environments), (cause) => {
      for (const pattern of patterns) assert.match(cause.message, pattern);
      assert.doesNotMatch(cause.message, NEVER_PRINTED);
      return true;
    });
  }
});

test("sem nenhuma chave de provedor a exigir, os dois pares novos bastam: o Environment antigo nao e lido (#487)", async () => {
  const fake = onePassword();

  const { env } = await loadOnePasswordEnvironment({ ...AUTH, ...WORKER }, { createClient: fake.createClient, localOverrides: {} });

  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-nova");
  assert.equal(env.VAULT_PRIVATE_KEY, "vault-nova");
  assert.deepEqual(fake.reads.sort(), ["id-auth-xyz", "id-worker-xyz"]);
});

test("um par pela metade diz qual metade falta", async () => {
  for (const [source, missing] of [
    [{ ...LEGACY, AUTH_OP_SERVICE_ACCOUNT_TOKEN: "token-auth-xyz" }, "AUTH_OP_ENVIRONMENT_ID"],
    [{ ...LEGACY, WORKER_OP_ENVIRONMENT_ID: "id-worker-xyz" }, "WORKER_OP_SERVICE_ACCOUNT_TOKEN"],
    [{ ...AUTH, OP_ENVIRONMENT_ID: "id-antigo-xyz" }, "OP_SERVICE_ACCOUNT_TOKEN"],
  ]) {
    await assert.rejects(load(source), (cause) => {
      assert.deepEqual(cause.missing, [missing]);
      assert.match(cause.message, new RegExp(`${missing} não está definido`));
      assert.doesNotMatch(cause.message, NEVER_PRINTED);
      return true;
    });
  }
});

test("sem par nenhum, a mensagem diz quais definir", async () => {
  await assert.rejects(load({}), (cause) => {
    for (const name of ["AUTH_OP_SERVICE_ACCOUNT_TOKEN", "AUTH_OP_ENVIRONMENT_ID", "WORKER_OP_SERVICE_ACCOUNT_TOKEN", "OP_SERVICE_ACCOUNT_TOKEN"]) {
      assert.ok(cause.message.includes(name), name);
    }
    return true;
  });
});

test("o erro do 1Password nao leva o id nem o token, mesmo que o SDK os repita", async () => {
  await assert.rejects(load({ ...LEGACY, AUTH_OP_SERVICE_ACCOUNT_TOKEN: "token-antigo-xyz", AUTH_OP_ENVIRONMENT_ID: "id-auth-xyz" }), (cause) => {
    assert.match(cause.message, /não foi possível ler o Environment auth_dev/);
    assert.doesNotMatch(cause.message, /-xyz/);
    return true;
  });
});

test("o relatorio do secrets:check separa por Environment o que resolveu e o que falta, so por nome", async () => {
  const { report, missing } = await inspectOnePasswordEnvironment(
    { ...LEGACY, ...AUTH },
    { createClient: onePassword({ auth: { ADMIN_PASSWORD: "senha-nova" } }).createClient, localOverrides: {} },
  );
  const of = Object.fromEntries(report.map((entry) => [entry.name, entry]));

  assert.deepEqual(of.auth_dev.resolved, ["ADMIN_PASSWORD"]);
  assert.deepEqual(of.auth_dev.missing, ["AUTH_KEY_ENCRYPTION_KEY"]);
  assert.equal(of.worker_dev.configured, false);
  const old = of["antigo"];
  assert.ok(old.resolved.includes("FREE_MODEL_API_KEY"));
  assert.ok(old.missing.includes("VAULT_PRIVATE_KEY"));
  assert.ok(!old.resolved.includes("AUTH_KEY_ENCRYPTION_KEY"), "o que e de auth_dev nao conta mais no antigo");
  assert.deepEqual(missing, ["AUTH_KEY_ENCRYPTION_KEY"]);
  assert.doesNotMatch(JSON.stringify(report), NEVER_PRINTED);
});

test("secrets:check-one acha a variavel no Environment novo, sem o par antigo", async () => {
  const value = await resolveOnePasswordSecret("ADMIN_PASSWORD", AUTH, { createClient: onePassword().createClient });
  assert.equal(value, "senha-nova");
});

test("um scope continua lendo so o par antigo, como em producao", async () => {
  const fake = onePassword();
  const { env } = await loadOnePasswordEnvironment(
    { ...LEGACY, ...AUTH, ...WORKER, ONEPASSWORD_SCOPE: "auth-runtime" },
    { createClient: fake.createClient, localOverrides: {} },
  );

  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek-antiga");
  assert.deepEqual(fake.reads, ["id-antigo-xyz"]);
});
