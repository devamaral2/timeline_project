// Fixa a lista fechada da #430 e as variaveis em transicao: acrescentar, tirar ou trocar uma variavel passa por aqui.
import test from "node:test";
import assert from "node:assert/strict";
import { ENVIRONMENTS, IN_TRANSITION, READABLE_NAMES, VERSIONED_NAMES } from "./environments.mjs";
import { readEnvKeys, scopeKeys, scopeNames } from "./loader.mjs";

const WORKER = ["VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_REQUEST_LIMIT"];

test("a lista fechada, por Environment", () => {
  assert.deepEqual(ENVIRONMENTS, {
    auth_prod: ["AUTH_KEY_ENCRYPTION_KEY"],
    auth_dev: ["AUTH_KEY_ENCRYPTION_KEY", "ADMIN_PASSWORD"],
    worker_prod: WORKER,
    worker_dev: WORKER,
    transcriber_prod: ["TRANSCRIBER_DEVICE_KEY", "HF_TOKEN"],
    pipeline_prod: ["DEPLOY_REPORT_DEVICE_KEY"],
  });
});

test("o que ainda esta em uso fica separado da lista final, com a issue que o tira", () => {
  assert.deepEqual(IN_TRANSITION, {
    431: [
      "AUTH_INTERNAL_SERVICE_KEY", "AGENT_RUN_TOKEN_SECRET", "AGENT_BOX_MASTER_SECRET", "BOX_CONTROLLER_TOKEN",
      "MCP_TOKEN", "MCP_OWNER_USER_ID", "BRAID_MCP_TOKEN",
    ],
    432: ["BONSAI_URL", "BONSAI_TOKEN", "AGENT_INJECTION_GUARD"],
    434: [
      "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
      "EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "GITHUB_MCP_TOKEN", "AI_MEMORY_URL",
    ],
    435: ["COMPOSIO_API_KEY"],
    461: [
      "AGENT_CONFIG_OWNER_USER_ID", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB", "DATABASE_URL",
      "AUTH_DATABASE_URL", "AUTH_TEST_DATABASE_URL",
    ],
  });
});

test("enderecos e ajustes do transcritor e do pipeline sao configuracao, nunca lida do 1Password (#459)", () => {
  for (const name of [
    "TRANSCRIBER_API_URL", "DEPLOY_REPORT_API_URL", "TRANSCRIBER_MAX_DURATION_HOURS", "TRANSCRIBER_MAX_AUDIO_MB",
    "TRANSCRIBER_CACHE_DIR", "TRANSCRIBER_CACHE_DAYS", "TRANSCRIBER_POLL_SECONDS",
  ]) {
    assert.ok(VERSIONED_NAMES.includes(name), name);
    assert.ok(!READABLE_NAMES.has(name), name);
  }
});

test("o carregador le do 1Password exatamente a lista fechada mais a transicao, sem nome repetido entre os dois", () => {
  const closed = new Set(Object.values(ENVIRONMENTS).flat());
  const transition = Object.values(IN_TRANSITION).flat();
  assert.equal(new Set(transition).size, transition.length);
  assert.deepEqual(transition.filter((name) => closed.has(name)), []);
  assert.deepEqual([...READABLE_NAMES].sort(), [...closed, ...transition].sort());
  assert.deepEqual(VERSIONED_NAMES.filter((name) => READABLE_NAMES.has(name)), []);
});

test("nenhum scope pede ao 1Password um nome fora das duas listas", () => {
  for (const scope of scopeNames()) {
    const { required, optional } = scopeKeys(scope);
    assert.deepEqual([...required, ...optional].filter((name) => !READABLE_NAMES.has(name)), [], scope);
  }
});

test("toda variavel do .env.example e segredo de uma das listas ou configuracao versionada", () => {
  assert.deepEqual(
    readEnvKeys().filter((name) => !READABLE_NAMES.has(name) && !VERSIONED_NAMES.includes(name)),
    [],
  );
});
