// Transcritor e pipeline no computador do dono (#459): cada um le so o proprio Environment com o proprio par, um continua
// sem o acesso do outro, o par antigo ainda vale e o transcritor sobe mesmo sem o 1Password. Sem SDK: um dublê por token.
import test from "node:test";
import assert from "node:assert/strict";
import { resolveReportTarget } from "../pipeline/report.mjs";
import { inspectOnePasswordEnvironment, loadOnePasswordEnvironment } from "./loader.mjs";

const OLD = { OP_SERVICE_ACCOUNT_TOKEN: "token-antigo-xyz", OP_ENVIRONMENT_ID: "id-antigo-xyz" };
const TRANSCRIBER = { TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN: "token-transcritor-xyz", TRANSCRIBER_OP_ENVIRONMENT_ID: "id-transcritor-xyz" };
const PIPELINE = { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "token-pipeline-xyz", PIPELINE_OP_ENVIRONMENT_ID: "id-pipeline-xyz" };
const TRANSCRIBER_UNIT = { ONEPASSWORD_SCOPE: "transcriber-runtime" };

const VALUES = {
  "token-antigo-xyz": ["id-antigo-xyz", {
    TRANSCRIBER_DEVICE_KEY: "bdk_antiga-transcritor", DEPLOY_REPORT_DEVICE_KEY: "bdk_antiga-pipeline", HF_TOKEN: "hf-antigo",
    TRANSCRIBER_API_URL: "https://endereco-antigo.test", DEPLOY_REPORT_API_URL: "https://endereco-antigo.test",
    TRANSCRIBER_POLL_SECONDS: "1", OPENROUTER_API_KEY: "de-outro-servico",
  }],
  "token-transcritor-xyz": ["id-transcritor-xyz", {
    TRANSCRIBER_DEVICE_KEY: "bdk_nova-transcritor", HF_TOKEN: "hf-novo", DEPLOY_REPORT_DEVICE_KEY: "bdk_no-lugar-errado",
  }],
  "token-pipeline-xyz": ["id-pipeline-xyz", { DEPLOY_REPORT_DEVICE_KEY: "bdk_nova-pipeline", HF_TOKEN: "hf-no-lugar-errado" }],
};

/** Cada token abre so o proprio Environment; um token em `revoked` nao abre nada. */
function onePassword({ revoked = [], values = VALUES } = {}) {
  const reads = [];
  return {
    reads,
    createClient: async (token) => ({
      environments: {
        listSecrets: async (environmentId) => {
          const [id, variables] = values[token] ?? [];
          if (revoked.includes(token) || id !== environmentId) throw new Error(`sem acesso a ${environmentId} com ${token}`);
          reads.push(environmentId);
          return Object.entries(variables).map(([name, value]) => ({ name, value, concealed: true }));
        },
      },
    }),
  };
}

const NEVER_PRINTED = /-xyz|bdk_|hf-/;
const noWait = { sleep: async () => {} };

const loadTranscriber = (source, fake) =>
  loadOnePasswordEnvironment({ ...TRANSCRIBER_UNIT, ...source }, { createClient: fake.createClient, localOverrides: {}, ...noWait });

async function reportTarget(source, fake) {
  const warnings = [];
  const target = await resolveReportTarget({
    env: source,
    warn: (message) => warnings.push(message),
    loadEnvironment: (scoped) => loadOnePasswordEnvironment(scoped, { createClient: fake.createClient, localOverrides: {} }),
    linkedWorktree: false,
  });
  return { target, warnings };
}

test("o transcritor le so transcriber_prod, com o par dele, mesmo com os outros pares no ambiente", async () => {
  const fake = onePassword();
  const { env, warnings } = await loadTranscriber({ ...OLD, ...PIPELINE, ...TRANSCRIBER }, fake);

  assert.deepEqual(fake.reads, ["id-transcritor-xyz"]);
  assert.equal(env.TRANSCRIBER_DEVICE_KEY, "bdk_nova-transcritor");
  assert.equal(env.HF_TOKEN, "hf-novo");
  assert.equal(env.DEPLOY_REPORT_DEVICE_KEY, undefined);
  assert.deepEqual(warnings, []);
});

test("o relator do pipeline le so pipeline_prod, com o par dele, e vai ao endereco versionado", async () => {
  const fake = onePassword();
  const { target, warnings } = await reportTarget({ ...OLD, ...TRANSCRIBER, ...PIPELINE }, fake);

  assert.deepEqual(fake.reads, ["id-pipeline-xyz"]);
  assert.equal(target.key, "bdk_nova-pipeline");
  assert.equal(target.url, "https://auth.braidapp.site");
  assert.deepEqual(warnings, []);
});

test("revogar o acesso do pipeline nao para o transcritor", async () => {
  const fake = onePassword({ revoked: ["token-pipeline-xyz"] });
  const source = { ...TRANSCRIBER, ...PIPELINE };

  const { env } = await loadTranscriber(source, fake);
  const { target, warnings } = await reportTarget(source, fake);

  assert.equal(env.TRANSCRIBER_DEVICE_KEY, "bdk_nova-transcritor");
  assert.equal(target, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /pipeline_prod/);
  assert.doesNotMatch(warnings[0], NEVER_PRINTED);
});

test("revogar o acesso do transcritor nao para o pipeline", async () => {
  const fake = onePassword({ revoked: ["token-transcritor-xyz"] });
  const source = { ...TRANSCRIBER, ...PIPELINE };

  const { env, warnings } = await loadTranscriber(source, fake);
  const { target } = await reportTarget(source, fake);

  assert.equal(env.TRANSCRIBER_DEVICE_KEY, undefined);
  assert.match(warnings.join("\n"), /transcriber_prod/);
  assert.doesNotMatch(warnings.join("\n"), NEVER_PRINTED);
  assert.equal(target.key, "bdk_nova-pipeline");
});

test("sem o par de um, o outro continua: cada um so precisa do proprio", async () => {
  const fake = onePassword();

  assert.equal((await loadTranscriber(TRANSCRIBER, fake)).env.TRANSCRIBER_DEVICE_KEY, "bdk_nova-transcritor");
  assert.equal((await reportTarget(PIPELINE, fake)).target.key, "bdk_nova-pipeline");
  assert.equal((await reportTarget(TRANSCRIBER, fake)).target, null);
  assert.equal((await loadTranscriber(PIPELINE, fake)).env.TRANSCRIBER_DEVICE_KEY, undefined);
});

test("o par antigo continua aceito ate a troca, limitado a lista de cada servico e sem o endereco guardado la", async () => {
  const fake = onePassword();

  const { env, warnings } = await loadTranscriber(OLD, fake);
  assert.equal(env.TRANSCRIBER_DEVICE_KEY, "bdk_antiga-transcritor");
  assert.equal(env.HF_TOKEN, "hf-antigo");
  for (const name of ["TRANSCRIBER_API_URL", "TRANSCRIBER_POLL_SECONDS", "DEPLOY_REPORT_DEVICE_KEY", "OPENROUTER_API_KEY"]) {
    assert.equal(env[name], undefined, name);
  }
  assert.match(warnings.join("\n"), /TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN.*usando o Environment antigo/);

  const pipeline = await reportTarget(OLD, fake);
  assert.equal(pipeline.target.key, "bdk_antiga-pipeline");
  assert.equal(pipeline.target.url, "https://auth.braidapp.site");
  assert.match(pipeline.warnings.join("\n"), /pipeline_prod.*usando o Environment antigo/);
  assert.doesNotMatch([...warnings, ...pipeline.warnings].join("\n"), NEVER_PRINTED);
});

test("o ajuste e o endereco que o servico recebeu no ambiente vencem", async () => {
  const given = { TRANSCRIBER_API_URL: "http://127.0.0.1:3102", TRANSCRIBER_POLL_SECONDS: "5" };
  const { env } = await loadTranscriber({ ...TRANSCRIBER, ...given }, onePassword());

  assert.equal(env.TRANSCRIBER_API_URL, "http://127.0.0.1:3102");
  assert.equal(env.TRANSCRIBER_POLL_SECONDS, "5");
});

test("quando falta uma variavel, a mensagem diz o nome dela e o Environment", async () => {
  const empty = {
    "token-transcritor-xyz": ["id-transcritor-xyz", {}],
    "token-pipeline-xyz": ["id-pipeline-xyz", {}],
  };
  const fake = onePassword({ values: empty });

  const { warnings } = await loadTranscriber(TRANSCRIBER, fake);
  assert.match(warnings.join("\n"), /falta TRANSCRIBER_DEVICE_KEY, HF_TOKEN no Environment transcriber_prod/);

  const pipeline = await reportTarget(PIPELINE, fake);
  assert.match(pipeline.warnings.join("\n"), /falta DEPLOY_REPORT_DEVICE_KEY no Environment pipeline_prod/);

  const inspected = await inspectOnePasswordEnvironment(
    { ...TRANSCRIBER_UNIT, ...TRANSCRIBER }, { createClient: fake.createClient, localOverrides: {} },
  );
  assert.deepEqual(inspected.report, [
    { name: "transcriber_prod", configured: true, resolved: [], missing: ["TRANSCRIBER_DEVICE_KEY", "HF_TOKEN"] },
  ]);
});

test("sem resposta do 1Password o transcritor tenta de novo e depois sobe sem a chave, avisando sem valores", async () => {
  let attempts = 0;
  const waits = [];
  const { env, warnings } = await loadOnePasswordEnvironment({ ...TRANSCRIBER_UNIT, ...TRANSCRIBER }, {
    createClient: async (token) => {
      attempts++;
      throw new Error(`falha de rede com ${token}`);
    },
    localOverrides: {},
    sleep: async (ms) => waits.push(ms),
  });

  assert.equal(attempts, 3);
  assert.equal(waits.length, 2);
  assert.equal(env.ONEPASSWORD_SCOPE, undefined);
  assert.equal(env.TRANSCRIBER_DEVICE_KEY, undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /falha de rede.*transcriber_prod.*sem a chave de produção/);
  assert.doesNotMatch(warnings[0], NEVER_PRINTED);
});

test("um 1Password pendurado nao prende o transcritor alem do prazo", async () => {
  const { env, warnings } = await loadOnePasswordEnvironment({ ...TRANSCRIBER_UNIT, ...TRANSCRIBER }, {
    createClient: () => new Promise(() => {}),
    localOverrides: {},
    deadlineMs: 20,
    retryDelaysMs: [],
  });

  assert.equal(env.TRANSCRIBER_DEVICE_KEY, undefined);
  assert.match(warnings[0], /não respondeu/);
});

test("sem par nenhum, ou pela metade, o transcritor sobe sem repetir e diz o nome que falta", async () => {
  for (const source of [{}, { TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN: "token-transcritor-xyz" }]) {
    const fake = onePassword();
    const waits = [];
    const { warnings } = await loadOnePasswordEnvironment(
      { ...TRANSCRIBER_UNIT, ...source }, { createClient: fake.createClient, localOverrides: {}, sleep: async (ms) => waits.push(ms) },
    );

    assert.deepEqual(waits, []);
    assert.deepEqual(fake.reads, []);
    assert.match(warnings.join("\n"), /TRANSCRIBER_OP_ENVIRONMENT_ID/);
    assert.doesNotMatch(warnings.join("\n"), NEVER_PRINTED);
  }
});

test("os outros escopos continuam recusando subir sem o 1Password", async () => {
  await assert.rejects(
    loadOnePasswordEnvironment({ ONEPASSWORD_SCOPE: "auth-runtime", ...TRANSCRIBER }, { localOverrides: {} }),
    /OP_SERVICE_ACCOUNT_TOKEN não está definido/,
  );
});
