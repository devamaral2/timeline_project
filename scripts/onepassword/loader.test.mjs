import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API_COPY, ENVIRONMENTS } from "./environments.mjs";
import {
  applyLocalOverrides, defaultScope, loadOnePasswordEnvironment, localDefaults, missingRequired, readEnvKeys, readLocalOverrides,
  scopeKeys, scopeNames,
} from "./loader.mjs";

test("uses the env example as the complete allowlist", () => {
  const keys = readEnvKeys();
  assert.ok(keys.includes("AUTH_KEY_ENCRYPTION_KEY"));
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.every((key) => /^[A-Z][A-Z0-9_]*$/.test(key)));
});

test("does not treat loader credentials as application variables", () => {
  const keys = readEnvKeys();
  for (const key of ["OP_SERVICE_ACCOUNT_TOKEN", "OP_ENVIRONMENT_ID", "AUTH_OP_SERVICE_ACCOUNT_TOKEN", "WORKER_OP_ENVIRONMENT_ID"]) {
    assert.equal(keys.includes(key), false, key);
  }
});

test("the Postgres leftovers and the config owner are gone from the env example (#461)", () => {
  const keys = readEnvKeys();
  for (const key of ["POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB", "POSTGRES_HOST_PORT", "DATABASE_URL", "AUTH_DATABASE_URL", "AUTH_TEST_DATABASE_URL", "AGENT_CONFIG_OWNER_USER_ID"]) {
    assert.equal(keys.includes(key), false, key);
  }
});

test("derives API_SERVICE_URL from a local API_PORT override", () => {
  const environment = applyLocalOverrides(
    { API_PORT: "3001", API_SERVICE_URL: "http://127.0.0.1:3001" },
    { API_PORT: "3101" },
  );

  assert.equal(environment.API_SERVICE_URL, "http://127.0.0.1:3101");
});

test("derives AGENT_LOCAL_BOX_URL from a local AGENT_BOX_PORT override, unless the override gives the URL", () => {
  assert.equal(applyLocalOverrides({}, { AGENT_BOX_PORT: "3801" }).AGENT_LOCAL_BOX_URL, "http://127.0.0.1:3801");
  assert.equal(applyLocalOverrides({}, { AGENT_BOX_PORT: "3801", AGENT_LOCAL_BOX_URL: "http://box:3800" }).AGENT_LOCAL_BOX_URL, "http://box:3800");
  assert.equal(applyLocalOverrides({}, {}).AGENT_LOCAL_BOX_URL, undefined);
});

test("the worker no longer derives or reads a local MCP URL: the app MCP is reached through the auth", () => {
  assert.equal(applyLocalOverrides({}, { MCP_PORT: "3908" }).BRAID_MCP_URL, undefined);
  assert.equal(applyLocalOverrides({ BRAID_MCP_URL: "http://127.0.0.1:3900/mcp" }, { MCP_PORT: "3908" }).BRAID_MCP_URL, "http://127.0.0.1:3900/mcp");
});

test("the names that left the loader are no longer accepted as local overrides", () => {
  const directory = mkdtempSync(join(tmpdir(), "braid-loader-"));
  try {
    const file = join(directory, ".env.local");
    const lines = ["AUTH_INTERNAL_SERVICE_KEY=x", "AGENT_CONFIG_OWNER_USER_ID=u", "POSTGRES_HOST_PORT=54391", "AUTH_POSTGRES_DB=d", "WEB_PORT=3100"];
    writeFileSync(file, `${lines.join("\n")}\n`);
    assert.deepEqual(readLocalOverrides(file), { WEB_PORT: "3100" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps the browser backend on Auth and the API service internal", () => {
  const environment = applyLocalOverrides(
    { API_PORT: "3001", AUTH_PORT: "3002", WEB_PORT: "3000" },
    { WORKTREE_SLUG: "minha-feature", API_PORT: "3101", AUTH_PORT: "3102", WEB_PORT: "3100" },
  );

  assert.equal(environment.BACKEND_URL, "http://127.0.0.1:3102");
  assert.equal(environment.API_SERVICE_URL, "http://127.0.0.1:3101");
  assert.equal(environment.AUTH_SERVICE_URL, "http://127.0.0.1:3102");
  assert.equal(environment.AUTH_WEB_APP_URL, "http://localhost:3100");
  assert.equal(environment.AUTH_DATABASE_URL, undefined);
});

test("keeps the worktree's own web origin", () => {
  const environment = applyLocalOverrides(
    { AUTH_PORT: "3102", WEB_PORT: "3100" },
    { WORKTREE_SLUG: "minha-feature", AUTH_WEB_APP_URL: "https://minha-feature.braid.local:8443" },
  );

  assert.equal(environment.AUTH_WEB_APP_URL, "https://minha-feature.braid.local:8443");
});

test("never builds a PostgreSQL URL: the one-off copy of the auth data takes AUTH_DATABASE_URL from whoever runs it", () => {
  const environment = applyLocalOverrides(
    { POSTGRES_USER: "u", POSTGRES_PASSWORD: "p", POSTGRES_DB: "d", AUTH_PORT: "3102", WEB_PORT: "3100" },
    { WORKTREE_SLUG: "minha-feature", POSTGRES_HOST_PORT: "54391" },
  );

  assert.equal(environment.AUTH_DATABASE_URL, undefined);
});

test("reads the worktree marker from .env.local", () => {
  const directory = mkdtempSync(join(tmpdir(), "braid-loader-"));
  try {
    const file = join(directory, ".env.local");
    writeFileSync(file, "WORKTREE_SLUG=minha-feature\nWEB_PORT=3100\nSEGREDO=nao\n");
    assert.deepEqual(readLocalOverrides(file), { WORKTREE_SLUG: "minha-feature", WEB_PORT: "3100" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the only scopes left are the transcriber and the pipeline, each with its own Environment and nothing required", () => {
  assert.deepEqual(scopeNames().sort(), ["pipeline-runtime", "transcriber-runtime"]);
  for (const [scope, environment] of [["transcriber-runtime", "transcriber_prod"], ["pipeline-runtime", "pipeline_prod"]]) {
    assert.deepEqual(scopeKeys(scope).required, [], scope);
    assert.deepEqual([...scopeKeys(scope).optional], [...ENVIRONMENTS[environment]], scope);
  }
  // Os servicos do cluster leem o Secret que o `pnpm secrets:push` envia, nao o 1Password (#461).
  for (const scope of ["api-runtime", "worker-runtime", "auth-runtime", "mcp-runtime", "box-controller-runtime", "web-build"]) {
    assert.throws(() => scopeKeys(scope), /scope desconhecido/, scope);
  }
});

test("the default scope (pnpm dev, worktrees) never carries the transcriber or pipeline production keys", () => {
  const scope = defaultScope();
  const keys = [...scope.required, ...scope.optional];

  for (const key of [...ENVIRONMENTS.transcriber_prod, ...ENVIRONMENTS.pipeline_prod]) assert.ok(!keys.includes(key), key);
});

test("the default scope does not require anything from PostgreSQL or from the config owner", () => {
  const keys = [...defaultScope().required, ...defaultScope().optional];
  assert.deepEqual(keys.filter((key) => /POSTGRES|DATABASE_URL|AGENT_CONFIG_OWNER/.test(key)), []);
});

test("the removed secrets are gone from the default scope and from every scope", () => {
  for (const scope of [defaultScope(), ...scopeNames().map((name) => scopeKeys(name))]) {
    for (const key of ["AGENT_BOX_MASTER_SECRET", "AGENT_BOX_TOKEN_SECRET", "AGENT_RUN_TOKEN_SECRET", "BOX_CONTROLLER_TOKEN", "AUTH_INTERNAL_SERVICE_KEY", "MCP_TOKEN"]) {
      assert.ok(!scope.optional.includes(key), key);
      assert.ok(!scope.required.includes(key), key);
    }
  }
});

test("the content check key and model are optional for the worker: without them the app still starts", () => {
  const scope = defaultScope();
  for (const key of ["FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_VISION_MODEL"]) {
    assert.ok(scope.optional.includes(key), key);
    assert.ok(!scope.required.includes(key), key);
  }
});

// #487: nenhuma chave de provedor de modelo nem de MCP externo vem do ambiente da instalacao; cada pessoa salva as suas no Vault.
const REMOVED_PROVIDER_KEYS = [
  "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
  "EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "GITHUB_MCP_TOKEN", "AI_MEMORY_URL",
];

/** Os Environments de mentira, sem SDK: o que `listSecrets` devolveria para cada par. */
const AUTH = { AUTH_OP_SERVICE_ACCOUNT_TOKEN: "token-auth", AUTH_OP_ENVIRONMENT_ID: "id-auth" };
const WORKER = { WORKER_OP_SERVICE_ACCOUNT_TOKEN: "token-worker", WORKER_OP_ENVIRONMENT_ID: "id-worker" };
const load = async ({ auth = { AUTH_KEY_ENCRYPTION_KEY: "kek", ADMIN_PASSWORD: "senha" }, worker = {}, localOverrides = {}, source = {} }) =>
  (await loadOnePasswordEnvironment({ ...AUTH, ...WORKER, ...source }, {
    createClient: async (token) => ({
      environments: {
        listSecrets: async () =>
          Object.entries(token === "token-auth" ? auth : worker).map(([name, value]) => ({ name, value, concealed: true })),
      },
    }),
    localOverrides,
  })).env;

test("no Environment asks for a provider or external service key, and the loader ignores them if they are there (#487)", async () => {
  const { required, optional } = defaultScope();
  for (const key of REMOVED_PROVIDER_KEYS) assert.ok(!required.includes(key) && !optional.includes(key), key);
  const stale = Object.fromEntries(REMOVED_PROVIDER_KEYS.map((key) => [key, "no-environment"]));
  const env = await load({ auth: { AUTH_KEY_ENCRYPTION_KEY: "k", ADMIN_PASSWORD: "k", ...stale }, worker: stale });
  for (const key of REMOVED_PROVIDER_KEYS) assert.equal(env[key], undefined, key);
});

test("the vault pair is optional, and a throwaway pair in .env.local wins over the Environment (ADR 0066)", async () => {
  for (const key of ["VAULT_PUBLIC_KEY", "VAULT_PRIVATE_KEY"]) assert.ok(defaultScope().optional.includes(key), key);

  const env = await load({
    worker: { VAULT_PRIVATE_KEY: "v1:do-environment" },
    localOverrides: { VAULT_PUBLIC_KEY: "v1:publica-local", VAULT_PRIVATE_KEY: "v1:privada-local" },
  });
  assert.equal(env.VAULT_PUBLIC_KEY, "v1:publica-local");
  assert.equal(env.VAULT_PRIVATE_KEY, "v1:privada-local");
});

test("without a scope, only secrets have to be in 1Password", () => {
  const { required } = defaultScope();
  const missing = missingRequired(required, new Map(), {}, localDefaults(undefined));

  // Uma chave nova aqui e uma chave a mais que todo ambiente de desenvolvimento precisa ter no 1Password: so segredo.
  assert.deepEqual(missing.sort(), ["ADMIN_PASSWORD", "AUTH_KEY_ENCRYPTION_KEY"]);
});

test("the local defaults send the browser through Auth and leave optional keys alone", () => {
  const defaults = localDefaults(undefined);

  assert.equal(defaults.BACKEND_URL, "http://127.0.0.1:3002");
  assert.equal(defaults.NODE_ENV, "development");
  for (const key of defaultScope().optional) assert.equal(defaults[key], undefined, key);
});

test("a scope never falls back to a local value from the env example", () => {
  for (const scope of scopeNames()) assert.deepEqual(localDefaults(scope), {});
});

test("derives AUTH_INTERNAL_URL from the worktree's own internal port, and never borrows the main checkout's", () => {
  const defaults = { AUTH_INTERNAL_PORT: "3700", AUTH_INTERNAL_URL: "http://127.0.0.1:3700" };
  assert.equal(applyLocalOverrides(defaults, { WORKTREE_SLUG: "a", AUTH_INTERNAL_PORT: "3701" }).AUTH_INTERNAL_URL, "http://127.0.0.1:3701");
  assert.equal(applyLocalOverrides(defaults, {}).AUTH_INTERNAL_URL, "http://127.0.0.1:3700");
  // Uma worktree preparada antes da porta interna fica sem ela, e nao no auth da principal.
  const old = applyLocalOverrides(defaults, { WORKTREE_SLUG: "velha" });
  assert.equal(old.AUTH_INTERNAL_PORT, undefined);
  assert.equal(old.AUTH_INTERNAL_URL, undefined);
});

test("in development addresses and ports come from the project and the worktree file, never from 1Password", async () => {
  const stale = {
    BACKEND_URL: "http://stale.example.test",
    AUTH_PORT: "9",
    AUTH_PASSWORD_EMAIL_LIMIT: "999",
    BRAID_MCP_URL: "http://stale.example.test/mcp",
  };
  const auth = { ...stale, ADMIN_PASSWORD: "senha", AUTH_KEY_ENCRYPTION_KEY: "kek" };

  const main = await load({ auth });
  assert.equal(main.BACKEND_URL, "http://127.0.0.1:3002");
  assert.equal(main.AUTH_PORT, "3002");
  assert.equal(main.AUTH_PASSWORD_EMAIL_LIMIT, "5");
  assert.equal(main.BRAID_MCP_URL, undefined);
  assert.equal(main.ADMIN_PASSWORD, "senha");

  const worktree = await load({ auth, localOverrides: { WORKTREE_SLUG: "minha-feature", AUTH_PORT: "3102", API_PORT: "3101" } });
  assert.equal(worktree.AUTH_PORT, "3102");
  assert.equal(worktree.BACKEND_URL, "http://127.0.0.1:3102");
  assert.equal(worktree.API_SERVICE_URL, "http://127.0.0.1:3101");
});

test("the machine owner is the access key kept in the machine's .env.local, never read from 1Password", async () => {
  const env = await load({
    auth: { AUTH_KEY_ENCRYPTION_KEY: "k", ADMIN_PASSWORD: "k", BRAID_OWNER_ACCESS_KEY: "bak_do-environment" },
    localOverrides: { BRAID_OWNER_ACCESS_KEY: "bak_da-worktree" },
  });
  assert.equal(env.BRAID_OWNER_ACCESS_KEY, "bak_da-worktree");
  assert.equal((await load({})).BRAID_OWNER_ACCESS_KEY, undefined);
});

test("the owner access key is read from .env.local by readLocalOverrides, and the old id names are not", () => {
  const dir = mkdtempSync(join(tmpdir(), "owner-key-"));
  const file = join(dir, ".env.local");
  writeFileSync(file, "BRAID_OWNER_ACCESS_KEY=bak_local\nMCP_OWNER_USER_ID=antigo\nAGENT_BOX_LOCAL_OWNER_USER_ID=antigo\n");
  try {
    assert.deepEqual(readLocalOverrides(file), { BRAID_OWNER_ACCESS_KEY: "bak_local" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a copia da API e um pedaco da lista do worker, sem a chave do vault nem a do modelo", () => {
  assert.deepEqual(API_COPY, ["VAULT_PUBLIC_KEY", "FREE_MODEL", "FREE_REQUEST_LIMIT"]);
  assert.deepEqual(API_COPY.filter((name) => !ENVIRONMENTS.worker_prod.includes(name)), []);
});
