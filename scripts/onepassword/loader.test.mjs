import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { API_COPY, ENVIRONMENTS } from "./environments.mjs";
import { readEnvKeys, readLocalOverrides, resolveEnvironmentWithClient, applyLocalOverrides, scopeKeys, scopeNames, defaultScope, localDefaults, missingRequired, loadOnePasswordEnvironment } from "./loader.mjs";

test("uses the env example as the complete allowlist", () => {
  const keys = readEnvKeys();
  assert.ok(keys.includes("DATABASE_URL"));
  assert.ok(keys.includes("AUTH_KEY_ENCRYPTION_KEY"));
  assert.equal(keys.includes("AUTH_POSTGRES_DB"), false);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.every((key) => /^[A-Z][A-Z0-9_]*$/.test(key)));
});

test("does not treat loader credentials as application variables", () => {
  const keys = readEnvKeys();
  assert.equal(keys.includes("OP_SERVICE_ACCOUNT_TOKEN"), false);
  assert.equal(keys.includes("OP_ENVIRONMENT_ID"), false);
});

test("resolves the complete contract before returning an environment", async () => {
  const client = {
    environments: {
      listSecrets: async (environmentId) => [
        { name: "DATABASE_URL", value: `value-for-${environmentId}-DATABASE_URL`, concealed: true },
        { name: "AUTH_KEY_ENCRYPTION_KEY", value: `value-for-${environmentId}-AUTH_KEY_ENCRYPTION_KEY`, concealed: true },
      ],
    },
  };

  await assert.doesNotReject(
    resolveEnvironmentWithClient(client, "timeline-local", ["DATABASE_URL", "AUTH_KEY_ENCRYPTION_KEY"]),
  );
});

test("asks 1Password to reveal the values: without reveal a concealed secret comes back empty", async () => {
  const calls = [];
  const client = {
    environments: {
      listSecrets: async (environmentId, reveal) => {
        calls.push([environmentId, reveal]);
        return [{ name: "AUTH_KEY_ENCRYPTION_KEY", value: reveal === true ? "chave-de-teste" : "", concealed: true }];
      },
    },
  };

  const entries = await resolveEnvironmentWithClient(client, "timeline-local", ["AUTH_KEY_ENCRYPTION_KEY"]);

  assert.deepEqual(entries, [["AUTH_KEY_ENCRYPTION_KEY", "chave-de-teste"]]);
  assert.deepEqual(calls, [["timeline-local", true]]);
});

test("stops on a response in another format, without printing any value", async () => {
  const secret = "valor-que-nao-pode-aparecer";
  const responses = [
    undefined,
    { variables: [{ name: "DATABASE_URL", value: secret }] },
    [null],
    [{ name: "DATABASE_URL", concealed: true }],
    [{ value: secret, concealed: true }],
  ];

  for (const response of responses) {
    const client = { environments: { listSecrets: async () => response } };
    await assert.rejects(resolveEnvironmentWithClient(client, "timeline-local", ["DATABASE_URL"]), (cause) => {
      assert.equal(cause.message, "[1Password] o Environment 'timeline-local' retornou uma resposta inválida");
      return true;
    });
  }
});

test("throws before startup and reports every unresolved variable", async () => {
  const client = {
    environments: {
      listSecrets: async () => [{ name: "DATABASE_URL", value: "", concealed: true }],
    },
  };

  await assert.rejects(
    resolveEnvironmentWithClient(client, "timeline-local", ["DATABASE_URL", "AUTH_KEY_ENCRYPTION_KEY"]),
    (cause) => {
      assert.match(cause.message, /configuração incompleta/);
      assert.match(cause.message, /DATABASE_URL/);
      assert.match(cause.message, /AUTH_KEY_ENCRYPTION_KEY/);
      return true;
    },
  );
});

test("uses safe initial values for non-secret local defaults", async () => {
  const client = {
    environments: {
      listSecrets: async () => [],
    },
  };

  const entries = await resolveEnvironmentWithClient(client, "timeline-local", ["AUTH_SERVICE_URL", "WEB_PORT"], {
    AUTH_SERVICE_URL: "http://127.0.0.1:3002",
    WEB_PORT: "3000",
  });

  assert.deepEqual(entries, [
    ["AUTH_SERVICE_URL", "http://127.0.0.1:3002"],
    ["WEB_PORT", "3000"],
  ]);
});

test("uses a safe API service URL when it is absent from 1Password", async () => {
  const client = {
    environments: {
      listSecrets: async () => [],
    },
  };

  const entries = await resolveEnvironmentWithClient(
    client,
    "timeline-local",
    ["API_SERVICE_URL"],
    { API_SERVICE_URL: "http://127.0.0.1:3101" },
  );

  assert.deepEqual(entries, [["API_SERVICE_URL", "http://127.0.0.1:3101"]]);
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

test("the old internal service key is no longer accepted as a local override", () => {
  const directory = mkdtempSync(join(tmpdir(), "braid-loader-"));
  try {
    const file = join(directory, ".env.local");
    writeFileSync(file, `AUTH_INTERNAL_SERVICE_KEY=${"x".repeat(32)}\nWEB_PORT=3100\n`);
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

test("points the one-off auth data copy at the local PostgreSQL named in .env.local", () => {
  // O .env.local da principal: sem WORKTREE_SLUG.
  const environment = applyLocalOverrides(
    { POSTGRES_USER: "timeline", POSTGRES_PASSWORD: "password", POSTGRES_DB: "timeline", AUTH_PORT: "3102", WEB_PORT: "3100" },
    { POSTGRES_HOST_PORT: "54391", AUTH_POSTGRES_DB: "timeline_antigo_auth" },
  );

  assert.equal(environment.AUTH_DATABASE_URL, "postgresql://timeline:password@127.0.0.1:54391/timeline_antigo_auth");
  assert.equal(environment.BACKEND_URL, "http://127.0.0.1:3102");
});

test("does not build a PostgreSQL URL without the PostgreSQL credentials", () => {
  const environment = applyLocalOverrides(
    { AUTH_DATABASE_URL: "postgres://from-1password", AUTH_PORT: "3102", WEB_PORT: "3100" },
    { POSTGRES_HOST_PORT: "54391" },
  );

  assert.equal(environment.AUTH_DATABASE_URL, "postgres://from-1password");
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

test("reports Environment API failures without starting the application", async () => {
  const client = {
    environments: {
      listSecrets: async () => {
        throw new Error("permission denied");
      },
    },
  };

  await assert.rejects(
    resolveEnvironmentWithClient(client, "timeline-local", ["DATABASE_URL"]),
    /não foi possível ler o Environment 'timeline-local': permission denied/,
  );
});

test("defines minimal production scopes without requiring mobile or test variables", () => {
  assert.deepEqual(scopeKeys("api-runtime").required, []);
  assert.deepEqual(scopeKeys("worker-runtime").required, []);
  assert.deepEqual(scopeKeys("auth-runtime").required, ["AUTH_KEY_ENCRYPTION_KEY"]);
  // O auth guarda tudo num arquivo SQLite (ADR 0025): a URL do Postgres nao e mais segredo de execucao.
  assert.ok(!scopeKeys("auth-runtime").required.includes("AUTH_DATABASE_URL"));
  // A imagem do web e construida so com valores versionados: nao existe scope de build (#451).
  assert.throws(() => scopeKeys("web-build"));
  // O MCP e o controlador dos boxes nao tem segredo proprio (#470): nenhum scope de 1Password.
  assert.throws(() => scopeKeys("mcp-runtime"));
  assert.throws(() => scopeKeys("box-controller-runtime"));
});

test("the transcriber and pipeline scopes carry only their own Environment and require nothing", () => {
  for (const [scope, environment] of [["transcriber-runtime", "transcriber_prod"], ["pipeline-runtime", "pipeline_prod"]]) {
    assert.deepEqual(scopeKeys(scope).required, [], scope);
    assert.deepEqual([...scopeKeys(scope).optional], [...ENVIRONMENTS[environment]], scope);
  }
});

test("the default scope (pnpm dev, worktrees) never carries the transcriber or pipeline production keys", () => {
  const scope = defaultScope();
  const keys = [...scope.required, ...scope.optional];

  for (const key of [...ENVIRONMENTS.transcriber_prod, ...ENVIRONMENTS.pipeline_prod]) assert.ok(!keys.includes(key), key);
});

test("the default scope does not require anything from PostgreSQL", () => {
  assert.deepEqual(defaultScope().required.filter((key) => /POSTGRES|DATABASE_URL/.test(key)), []);
});

test("there is no 1Password scope for the user box or for the box controller: they have no shared secret", () => {
  assert.throws(() => scopeKeys("agent-box-runtime"));
  assert.throws(() => scopeKeys("box-controller-runtime"));
});

test("the box master secret and the run token secret are gone from every scope and from the default scope", () => {
  for (const scope of [defaultScope(), ...scopeNames().map((name) => scopeKeys(name))]) {
    for (const key of ["AGENT_BOX_MASTER_SECRET", "AGENT_BOX_TOKEN_SECRET", "AGENT_RUN_TOKEN_SECRET", "BOX_CONTROLLER_TOKEN", "AUTH_INTERNAL_SERVICE_KEY", "MCP_TOKEN"]) {
      assert.ok(!scope.optional.includes(key), key);
      assert.ok(!scope.required.includes(key), key);
    }
  }
});

test("the content check key and model are optional for the worker (default and worker scopes): without them the app still starts", () => {
  for (const scope of [defaultScope(), scopeKeys("worker-runtime")]) {
    for (const key of ["FREE_MODEL_API_KEY", "FREE_MODEL"]) {
      assert.ok(scope.optional.includes(key), key);
      assert.ok(!scope.required.includes(key), key);
    }
  }
});

// #487: nenhuma chave de provedor de modelo nem de MCP externo vem do ambiente da instalacao; cada pessoa salva as suas no Vault.
const REMOVED_PROVIDER_KEYS = [
  "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
  "EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "GITHUB_MCP_TOKEN", "AI_MEMORY_URL",
];

test("no scope asks 1Password for a provider or external service key, and the loader ignores them if they are there (#487)", async () => {
  for (const scope of [...scopeNames(), "default"]) {
    const { required, optional } = scope === "default" ? defaultScope() : scopeKeys(scope);
    for (const key of REMOVED_PROVIDER_KEYS) {
      assert.ok(!required.includes(key) && !optional.includes(key), `${scope}: ${key}`);
    }
  }
  const environment = { AUTH_KEY_ENCRYPTION_KEY: "k", ADMIN_PASSWORD: "k", ...Object.fromEntries(REMOVED_PROVIDER_KEYS.map((key) => [key, "no-environment"])) };
  for (const scope of [undefined, "api-runtime", "worker-runtime"]) {
    const env = await load({ scope, environment });
    for (const key of REMOVED_PROVIDER_KEYS) assert.equal(env[key], undefined, `${scope}: ${key}`);
  }
});

// Os contratos sao fechados (#453): a API e o worker sao dois containers, e cada um pede so o que o proprio codigo le. Uma
// variavel nova passa por aqui.
const API_KEYS = ["AGENT_CONFIG_OWNER_USER_ID", "FREE_MODEL", "FREE_REQUEST_LIMIT", "MCP_OWNER_USER_ID"];
const WORKER_KEYS = [
  "AGENT_CONFIG_OWNER_USER_ID", "FREE_MODEL", "FREE_MODEL_API_KEY", "FREE_REQUEST_LIMIT", "MCP_OWNER_USER_ID", "VAULT_PRIVATE_KEY",
];
const keysOf = (name) => [...scopeKeys(name).required, ...scopeKeys(name).optional].sort();

test("the API and the worker have their own closed lists of variables", () => {
  assert.deepEqual(keysOf("api-runtime"), API_KEYS);
  assert.deepEqual(keysOf("worker-runtime"), WORKER_KEYS);
});

test("each of the two containers receives only the variables of its own contract", async () => {
  const everything = Object.fromEntries(readEnvKeys().map((key) => [key, `segredo-${key}`]));

  const api = await load({ scope: "api-runtime", environment: everything });
  const worker = await load({ scope: "worker-runtime", environment: everything });

  for (const key of ["AGENT_RUN_TOKEN_SECRET", "AGENT_BOX_MASTER_SECRET", "AUTH_KEY_ENCRYPTION_KEY", "VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY"]) {
    assert.equal(api[key], undefined, key);
  }
  for (const key of ["AUTH_INTERNAL_SERVICE_KEY", "AUTH_KEY_ENCRYPTION_KEY", "BOX_CONTROLLER_TOKEN", "ADMIN_PASSWORD"]) {
    assert.equal(worker[key], undefined, key);
  }
  assert.equal(api.MCP_OWNER_USER_ID, "segredo-MCP_OWNER_USER_ID");
});

test("under a scope, what the container already has (the manifest) wins over the local default", async () => {
  // Os dois containers tem de ler a mesma pasta de arquivos do agente, no volume: o padrao local (a pasta pessoal) e de cada
  // container, e o que o Environment disser fica de fora (nao e segredo e nao esta no contrato).
  for (const scope of ["api-runtime", "worker-runtime"]) {
    const env = await load({ scope, source: { AGENT_FILES_DIR: "/data/agent-files" }, environment: { MCP_OWNER_USER_ID: "dono", AGENT_FILES_DIR: "/tmp/outra" } });
    assert.equal(env.AGENT_FILES_DIR, "/data/agent-files", scope);
  }
});

test("the run token secret is gone from the default scope and from every scope", () => {
  assert.ok(!defaultScope().optional.includes("AGENT_RUN_TOKEN_SECRET"));
  assert.ok(!defaultScope().required.includes("AGENT_RUN_TOKEN_SECRET"));
  for (const scope of scopeNames()) assert.ok(!scopeKeys(scope).optional.includes("AGENT_RUN_TOKEN_SECRET"), scope);
});

test("the vault pair is optional, and a throwaway pair in .env.local wins over the Environment (ADR 0066)", async () => {
  for (const key of ["VAULT_PUBLIC_KEY", "VAULT_PRIVATE_KEY"]) assert.ok(defaultScope().optional.includes(key), key);

  const env = await load({
    environment: { AUTH_KEY_ENCRYPTION_KEY: "k", ADMIN_PASSWORD: "k", VAULT_PRIVATE_KEY: "v1:do-environment" },
    localOverrides: { VAULT_PUBLIC_KEY: "v1:publica-local", VAULT_PRIVATE_KEY: "v1:privada-local" },
  });
  assert.equal(env.VAULT_PUBLIC_KEY, "v1:publica-local");
  assert.equal(env.VAULT_PRIVATE_KEY, "v1:privada-local");
});

test("without a scope, only secrets have to be in 1Password", () => {
  const { required } = defaultScope();
  const missing = missingRequired(required, new Map(), {}, localDefaults(undefined));

  // Uma chave nova aqui e uma chave a mais que todo ambiente de desenvolvimento precisa ter no 1Password: so segredo.
  assert.deepEqual(missing.sort(), [
    "ADMIN_PASSWORD",
    "AUTH_KEY_ENCRYPTION_KEY",
  ]);
});

test("the local defaults send the browser through Auth and leave optional keys alone", () => {
  const defaults = localDefaults(undefined);

  assert.equal(defaults.BACKEND_URL, "http://127.0.0.1:3002");
  assert.equal(defaults.NODE_ENV, "development");
  for (const key of defaultScope().optional) assert.equal(defaults[key], undefined, key);
});

test("a production scope never falls back to a local value from the env example", () => {
  for (const scope of ["api-runtime", "auth-runtime"]) assert.deepEqual(localDefaults(scope), {});

  const missing = missingRequired(scopeKeys("auth-runtime").required, new Map(), {}, localDefaults("auth-runtime"));
  assert.deepEqual(missing, ["AUTH_KEY_ENCRYPTION_KEY"]);
});

/** Um Environment de mentira, sem SDK: o que `listSecrets` devolveria para estes pares. */
const fakeClient = (variables) => ({
  environments: { listSecrets: async () => Object.entries(variables).map(([name, value]) => ({ name, value, concealed: true })) },
});
const credentials = { OP_SERVICE_ACCOUNT_TOKEN: "token-de-teste", OP_ENVIRONMENT_ID: "env-de-teste" };
const load = async ({ scope, source = {}, environment = {}, localOverrides = {} }) =>
  (await loadOnePasswordEnvironment(
    { ...credentials, ...(scope ? { ONEPASSWORD_SCOPE: scope } : {}), ...source },
    { client: fakeClient(environment), localOverrides },
  )).env;

// O que um Environment antigo ainda pode trazer: nada disso vale mais do que o manifesto.
const STALE = {
  NODE_ENV: "development",
  API_SERVICE_URL: "http://stale.example.test",
  AUTH_SERVICE_URL: "http://stale.example.test",
  AUTH_WEB_APP_URL: "http://stale.example.test",
  AUTH_ISSUER: "http://stale.example.test",
  AUTH_AUDIENCE: "stale",
  AUTH_PASSWORD_EMAIL_LIMIT: "999",
  API_PORT: "9",
  MCP_URL: "http://stale.example.test/mcp",
  DESCONHECIDA: "fora-das-listas",
};

test("auth in production: what the manifest defines survives a stale Environment", async () => {
  const manifest = {
    NODE_ENV: "production",
    API_SERVICE_URL: "http://api.braid.svc.cluster.local:3001",
    AUTH_WEB_APP_URL: "https://web.example.test",
    AUTH_PASSWORD_EMAIL_LIMIT: "5",
  };

  const env = await load({
    scope: "auth-runtime",
    source: manifest,
    environment: { ...STALE, AUTH_KEY_ENCRYPTION_KEY: "kek" },
  });

  for (const [key, value] of Object.entries(manifest)) assert.equal(env[key], value, key);
  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek");
  for (const key of ["AUTH_ISSUER", "AUTH_AUDIENCE", "AUTH_SERVICE_URL", "DESCONHECIDA"]) {
    assert.equal(env[key], undefined, key);
  }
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

test("a variavel que falta num scope vai no erro por nome, para o aviso do deploy, sem nenhum valor", async () => {
  const client = { environments: { listSecrets: async () => [{ name: "ADMIN_PASSWORD", value: "s3gr3d0".repeat(6) }] } };

  await assert.rejects(
    loadOnePasswordEnvironment({ OP_SERVICE_ACCOUNT_TOKEN: "t", OP_ENVIRONMENT_ID: "e", ONEPASSWORD_SCOPE: "auth-runtime" }, { client }),
    (cause) => {
      assert.deepEqual(cause.missing, ["AUTH_KEY_ENCRYPTION_KEY"]);
      assert.doesNotMatch(cause.message, /s3gr3d0/);
      return true;
    },
  );
});

test("o exec deixa o nome que falta na mensagem de termino do container, e so o nome", () => {
  const folder = mkdtempSync(join(tmpdir(), "termination-"));
  const log = join(folder, "termination-log");
  writeFileSync(log, "");
  const run = spawnSync("node", [join(dirname(fileURLToPath(import.meta.url)), "exec.mjs"), "true"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, BRAID_TERMINATION_LOG: log, OP_ENVIRONMENT_ID: "e" },
  });

  assert.equal(run.status, 1);
  assert.equal(readFileSync(log, "utf8"), "variaveis ausentes: OP_SERVICE_ACCOUNT_TOKEN\n");
  rmSync(folder, { recursive: true, force: true });
});

test("api in production: the manifest address wins, and no loopback is injected when it is absent", async () => {
  const secrets = { MCP_OWNER_USER_ID: "dono" };

  const api = await load({ scope: "api-runtime", source: { AUTH_SERVICE_URL: "http://auth:3002" }, environment: { ...STALE, ...secrets } });
  assert.equal(api.AUTH_SERVICE_URL, "http://auth:3002");
  assert.equal(api.API_SERVICE_URL, undefined);
  assert.equal(api.MCP_URL, undefined);

  const bare = await load({ scope: "api-runtime", environment: secrets });
  for (const key of ["AUTH_SERVICE_URL", "API_SERVICE_URL", "API_PORT", "WEB_PORT", "AGENT_FILES_DIR"]) {
    assert.equal(bare[key], undefined, key);
  }
});

test("in production the manifest also wins over a variable still in transition", async () => {
  const env = await load({
    scope: "api-runtime",
    source: { AGENT_CONFIG_OWNER_USER_ID: "do-manifesto" },
    environment: { AGENT_CONFIG_OWNER_USER_ID: "do-environment", MCP_OWNER_USER_ID: "dono" },
  });

  assert.equal(env.AGENT_CONFIG_OWNER_USER_ID, "do-manifesto");
});

test("in development addresses and ports come from the project and the worktree file, never from 1Password", async () => {
  const environment = {
    BACKEND_URL: "http://stale.example.test",
    AUTH_PORT: "9",
    AUTH_PASSWORD_EMAIL_LIMIT: "999",
    BRAID_MCP_URL: "http://stale.example.test/mcp",
    ADMIN_PASSWORD: "senha",
    AUTH_KEY_ENCRYPTION_KEY: "kek",
    OPENROUTER_API_KEY: "openrouter",
  };

  const main = await load({ environment });
  assert.equal(main.BACKEND_URL, "http://127.0.0.1:3002");
  assert.equal(main.AUTH_PORT, "3002");
  assert.equal(main.AUTH_PASSWORD_EMAIL_LIMIT, "5");
  assert.equal(main.BRAID_MCP_URL, undefined);
  assert.equal(main.ADMIN_PASSWORD, "senha");

  const worktree = await load({ environment, localOverrides: { WORKTREE_SLUG: "minha-feature", AUTH_PORT: "3102", API_PORT: "3101" } });
  assert.equal(worktree.AUTH_PORT, "3102");
  assert.equal(worktree.BACKEND_URL, "http://127.0.0.1:3102");
  assert.equal(worktree.API_SERVICE_URL, "http://127.0.0.1:3101");
});

test("o que vem do Secret do servico vence o Environment do 1Password (ADR 0059)", async () => {
  const fromSecret = { AUTH_KEY_ENCRYPTION_KEY: "do-secret-novo" };
  const environment = { AUTH_KEY_ENCRYPTION_KEY: "do-caminho-antigo", ADMIN_PASSWORD: "k" };

  const env = await load({ scope: "auth-runtime", source: fromSecret, environment });
  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "do-secret-novo");

  // Sem o Secret, o caminho antigo continua valendo; sem a chave no caminho antigo, o Secret basta.
  assert.equal((await load({ scope: "auth-runtime", environment })).AUTH_KEY_ENCRYPTION_KEY, "do-caminho-antigo");
  assert.equal((await load({ scope: "auth-runtime", source: fromSecret, environment: { ADMIN_PASSWORD: "k" } })).AUTH_KEY_ENCRYPTION_KEY, "do-secret-novo");

  // A chave do vault so chega pelo Secret do worker: o contrato dele no carregador nao a pede ao 1Password.
  const worker = await load({ scope: "worker-runtime", source: { VAULT_PRIVATE_KEY: "do-secret-novo" } });
  assert.equal(worker.VAULT_PRIVATE_KEY, "do-secret-novo");
});

test("a copia da API e um pedaco da lista do worker, sem a chave do vault nem a do modelo", () => {
  assert.deepEqual(API_COPY, ["FREE_MODEL", "FREE_REQUEST_LIMIT"]);
  assert.deepEqual(API_COPY.filter((name) => !ENVIRONMENTS.worker_prod.includes(name)), []);
});
