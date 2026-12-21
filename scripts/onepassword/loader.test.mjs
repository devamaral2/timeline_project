import { createHmac } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { API_COPY, ENVIRONMENTS } from "./environments.mjs";
import { readEnvKeys, readLocalOverrides, resolveEnvironmentWithClient, applyLocalOverrides, scopeKeys, defaultScope, localDefaults, missingRequired, loadOnePasswordEnvironment } from "./loader.mjs";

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

test("derives BRAID_MCP_URL from a local MCP_PORT override, over the 1Password value, unless the override gives the URL", () => {
  const fromOnePassword = { BRAID_MCP_URL: "http://127.0.0.1:3900/mcp" };
  assert.equal(applyLocalOverrides(fromOnePassword, { MCP_PORT: "3908" }).BRAID_MCP_URL, "http://127.0.0.1:3908/mcp");
  assert.equal(applyLocalOverrides({}, { MCP_PORT: "3908", BRAID_MCP_URL: "http://mcp:3003/mcp" }).BRAID_MCP_URL, "http://mcp:3003/mcp");
  assert.equal(applyLocalOverrides(fromOnePassword, {}).BRAID_MCP_URL, "http://127.0.0.1:3900/mcp");
});

test("allows a local override for the shared API/Auth service key", async () => {
  const client = {
    environments: {
      listSecrets: async () => [],
    },
  };

  const entries = await resolveEnvironmentWithClient(
    client,
    "timeline-local",
    ["AUTH_INTERNAL_SERVICE_KEY"],
    { AUTH_INTERNAL_SERVICE_KEY: "timeline-local-internal-service-key-20260920" },
  );

  assert.deepEqual(entries, [
    ["AUTH_INTERNAL_SERVICE_KEY", "timeline-local-internal-service-key-20260920"],
  ]);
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

test("never swaps the transcriber production address for a worktree's gateway", () => {
  // O destino de producao e o par endereco + chave do 1Password; as worktrees o transcritor descobre sozinho.
  const fromOnePassword = { TRANSCRIBER_API_URL: "https://auth.example.test", AUTH_PORT: "3002", WEB_PORT: "3000" };

  for (const overrides of [{}, { AUTH_PORT: "3102" }, { WORKTREE_SLUG: "minha-feature", AUTH_PORT: "3102" }]) {
    assert.equal(applyLocalOverrides(fromOnePassword, overrides).TRANSCRIBER_API_URL, "https://auth.example.test");
  }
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
  assert.deepEqual(scopeKeys("api-runtime").required, ["AUTH_INTERNAL_SERVICE_KEY"]);
  assert.deepEqual(scopeKeys("worker-runtime").required, []);
  assert.ok(scopeKeys("auth-runtime").required.includes("AUTH_KEY_ENCRYPTION_KEY"));
  // O auth guarda tudo num arquivo SQLite (ADR 0025): a URL do Postgres nao e mais segredo de execucao.
  assert.ok(!scopeKeys("auth-runtime").required.includes("AUTH_DATABASE_URL"));
  // A imagem do web e construida so com valores versionados: nao existe scope de build (#451).
  assert.throws(() => scopeKeys("web-build"));
  assert.deepEqual(scopeKeys("mcp-runtime").required, ["MCP_TOKEN", "AUTH_INTERNAL_SERVICE_KEY", "MCP_OWNER_USER_ID"]);
});

test("the transcriber scope starts without a production target", () => {
  assert.deepEqual(scopeKeys("transcriber-runtime").required, []);
  for (const key of ["TRANSCRIBER_API_URL", "TRANSCRIBER_DEVICE_KEY", "HF_TOKEN"]) {
    assert.ok(scopeKeys("transcriber-runtime").optional.includes(key));
  }
});

test("the default scope loads the transcriber keys when present but does not require them", () => {
  const scope = defaultScope();

  for (const key of ["TRANSCRIBER_API_URL", "TRANSCRIBER_DEVICE_KEY"]) {
    assert.ok(scope.optional.includes(key));
    assert.ok(!scope.required.includes(key));
  }
});

test("the pipeline scope carries the deploy report pair and requires nothing", () => {
  assert.deepEqual(scopeKeys("pipeline-runtime").required, []);
  for (const key of ["DEPLOY_REPORT_API_URL", "DEPLOY_REPORT_DEVICE_KEY"]) {
    assert.ok(scopeKeys("pipeline-runtime").optional.includes(key));
  }
});

test("the default scope loads the deploy report keys when present but does not require them", () => {
  const scope = defaultScope();

  for (const key of ["DEPLOY_REPORT_API_URL", "DEPLOY_REPORT_DEVICE_KEY"]) {
    assert.ok(scope.optional.includes(key));
    assert.ok(!scope.required.includes(key));
  }
});

test("the default scope does not require anything from PostgreSQL", () => {
  assert.deepEqual(defaultScope().required.filter((key) => /POSTGRES|DATABASE_URL/.test(key)), []);
});

test("the box controller scope needs only the box master secret and its own token: no model, MCP or run token key (ADR 0057)", () => {
  assert.deepEqual(scopeKeys("box-controller-runtime").required, ["AGENT_BOX_MASTER_SECRET", "BOX_CONTROLLER_TOKEN"]);
  assert.deepEqual(scopeKeys("box-controller-runtime").optional, []);
});

test("there is no 1Password scope for the user box: its owner and secret come from the Secret the controller creates", () => {
  assert.throws(() => scopeKeys("agent-box-runtime"));
});

test("the box master secret is optional for the worker (default and worker scopes) and never in the API or MCP scope", () => {
  for (const scope of [defaultScope(), scopeKeys("worker-runtime")]) {
    assert.ok(scope.optional.includes("AGENT_BOX_MASTER_SECRET"));
    assert.ok(!scope.required.includes("AGENT_BOX_MASTER_SECRET"));
  }
  for (const name of ["api-runtime", "mcp-runtime"]) assert.ok(!scopeKeys(name).optional.includes("AGENT_BOX_MASTER_SECRET"), name);
});

test("the content check key and model are optional for the worker (default and worker scopes): without them the app still starts", () => {
  for (const scope of [defaultScope(), scopeKeys("worker-runtime")]) {
    for (const key of ["FREE_MODEL_API_KEY", "FREE_MODEL"]) {
      assert.ok(scope.optional.includes(key), key);
      assert.ok(!scope.required.includes(key), key);
    }
  }
});

test("the default scope loads the external MCP keys when present but requires none", () => {
  const keys = ["EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "GITHUB_MCP_TOKEN", "AI_MEMORY_URL", "BRAID_MCP_URL", "BRAID_MCP_TOKEN"];
  for (const key of keys) {
    assert.ok(defaultScope().optional.includes(key), key);
    assert.ok(!defaultScope().required.includes(key), key);
  }
});

// Os contratos sao fechados (#453): a API e o worker sao dois containers, e cada um pede so o que o proprio codigo le. Uma
// variavel nova passa por aqui.
const API_KEYS = [
  "AGENT_CONFIG_OWNER_USER_ID", "ANTHROPIC_API_KEY", "AUTH_INTERNAL_SERVICE_KEY", "COMPOSIO_API_KEY", "MCP_OWNER_USER_ID", "MCP_TOKEN",
  "OPENAI_API_KEY", "OPENROUTER_API_KEY",
];
const WORKER_KEYS = [
  "AGENT_BOX_MASTER_SECRET", "AGENT_CONFIG_OWNER_USER_ID", "AGENT_INJECTION_GUARD", "AGENT_RUN_TOKEN_SECRET", "AI_MEMORY_URL",
  "ANTHROPIC_API_KEY", "BONSAI_TOKEN", "BONSAI_URL", "BRAID_MCP_TOKEN", "COMPOSIO_API_KEY", "EXA_API_KEY",
  "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "FREE_MODEL", "FREE_MODEL_API_KEY", "GITHUB_MCP_TOKEN", "MCP_OWNER_USER_ID", "MCP_TOKEN", "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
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

  for (const key of ["AGENT_RUN_TOKEN_SECRET", "AGENT_BOX_MASTER_SECRET", "BONSAI_TOKEN", "EXA_API_KEY", "GITHUB_MCP_TOKEN", "AUTH_KEY_ENCRYPTION_KEY"]) {
    assert.equal(api[key], undefined, key);
  }
  for (const key of ["AUTH_INTERNAL_SERVICE_KEY", "AUTH_KEY_ENCRYPTION_KEY", "BOX_CONTROLLER_TOKEN", "ADMIN_PASSWORD"]) {
    assert.equal(worker[key], undefined, key);
  }
  assert.equal(api.AUTH_INTERNAL_SERVICE_KEY, "segredo-AUTH_INTERNAL_SERVICE_KEY");
  assert.equal(worker.AGENT_BOX_MASTER_SECRET, "segredo-AGENT_BOX_MASTER_SECRET");
});

test("the API gets only the screen root derived from the box master secret, never the master; the worker does not get it (ADR 0065)", async () => {
  const master = "m".repeat(40);
  const environment = { AUTH_INTERNAL_SERVICE_KEY: "k", AGENT_BOX_MASTER_SECRET: master };
  const expected = createHmac("sha256", master).update("braid-screen-root:v1").digest("hex");

  const api = await load({ scope: "api-runtime", environment });
  assert.equal(api.AGENT_SCREEN_ROOT_SECRET, expected);
  assert.equal(api.AGENT_BOX_MASTER_SECRET, undefined);
  assert.equal((await load({ scope: "worker-runtime", environment })).AGENT_SCREEN_ROOT_SECRET, undefined);
  assert.equal((await load({ scope: "api-runtime", environment: { AUTH_INTERNAL_SERVICE_KEY: "k" } })).AGENT_SCREEN_ROOT_SECRET, undefined);
  assert.equal((await load({ scope: "api-runtime", environment: { ...environment, AGENT_BOX_MASTER_SECRET: "curto" } })).AGENT_SCREEN_ROOT_SECRET, undefined);
  // No `pnpm dev`, um mestre exportado no terminal (o que o worker e o box locais usam) tambem vira raiz; num container, nao.
  const source = { AGENT_BOX_MASTER_SECRET: master };
  const required = Object.fromEntries(defaultScope().required.map((key) => [key, "k"]));
  assert.equal((await load({ source, environment: required })).AGENT_SCREEN_ROOT_SECRET, expected);
  assert.equal((await load({ scope: "api-runtime", source, environment: { AUTH_INTERNAL_SERVICE_KEY: "k" } })).AGENT_SCREEN_ROOT_SECRET, undefined);
});

test("under a scope, what the container already has (the manifest) wins over the local default", async () => {
  // Os dois containers tem de ler a mesma pasta de arquivos do agente, no volume: o padrao local (a pasta pessoal) e de cada
  // container, e o que o Environment disser fica de fora (nao e segredo e nao esta no contrato).
  for (const scope of ["api-runtime", "worker-runtime"]) {
    const env = await load({ scope, source: { AGENT_FILES_DIR: "/data/agent-files" }, environment: { AUTH_INTERNAL_SERVICE_KEY: "k", AGENT_FILES_DIR: "/tmp/outra" } });
    assert.equal(env.AGENT_FILES_DIR, "/data/agent-files", scope);
  }
});

test("the run token secret is optional for the worker (default scope) and for the MCP", () => {
  assert.ok(defaultScope().optional.includes("AGENT_RUN_TOKEN_SECRET"));
  assert.ok(!defaultScope().required.includes("AGENT_RUN_TOKEN_SECRET"));
  for (const scope of ["mcp-runtime"]) {
    assert.ok(scopeKeys(scope).optional.includes("AGENT_RUN_TOKEN_SECRET"), scope);
    assert.ok(!scopeKeys(scope).required.includes("AGENT_RUN_TOKEN_SECRET"), scope);
  }
});

test("without a scope, only secrets have to be in 1Password", () => {
  const { required } = defaultScope();
  const missing = missingRequired(required, new Map(), {}, localDefaults(undefined));

  // Uma chave nova aqui e uma chave a mais que todo ambiente de desenvolvimento precisa ter no 1Password: so segredo.
  assert.deepEqual(missing.sort(), [
    "ADMIN_PASSWORD",
    "AUTH_INTERNAL_SERVICE_KEY",
    "AUTH_KEY_ENCRYPTION_KEY",
    "OPENROUTER_API_KEY",
  ]);
});

test("the local defaults send the browser through Auth and leave optional keys alone", () => {
  const defaults = localDefaults(undefined);

  assert.equal(defaults.BACKEND_URL, "http://127.0.0.1:3002");
  assert.equal(defaults.NODE_ENV, "development");
  for (const key of defaultScope().optional) assert.equal(defaults[key], undefined, key);
});

test("a production scope never falls back to a local value from the env example", () => {
  for (const scope of ["api-runtime", "auth-runtime", "mcp-runtime"]) assert.deepEqual(localDefaults(scope), {});

  const missing = missingRequired(scopeKeys("auth-runtime").required, new Map(), {}, localDefaults("auth-runtime"));
  assert.deepEqual(missing, ["AUTH_KEY_ENCRYPTION_KEY", "AUTH_INTERNAL_SERVICE_KEY"]);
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
    environment: { ...STALE, AUTH_KEY_ENCRYPTION_KEY: "kek", AUTH_INTERNAL_SERVICE_KEY: "chave-interna" },
  });

  for (const [key, value] of Object.entries(manifest)) assert.equal(env[key], value, key);
  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "kek");
  assert.equal(env.AUTH_INTERNAL_SERVICE_KEY, "chave-interna");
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
  const client = { environments: { listSecrets: async () => [{ name: "BOX_CONTROLLER_TOKEN", value: "s3gr3d0".repeat(6) }] } };

  await assert.rejects(
    loadOnePasswordEnvironment({ OP_SERVICE_ACCOUNT_TOKEN: "t", OP_ENVIRONMENT_ID: "e", ONEPASSWORD_SCOPE: "box-controller-runtime" }, { client }),
    (cause) => {
      assert.deepEqual(cause.missing, ["AGENT_BOX_MASTER_SECRET"]);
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

test("api and mcp in production: the manifest address wins, and no loopback is injected when it is absent", async () => {
  const secrets = { AUTH_INTERNAL_SERVICE_KEY: "chave", MCP_TOKEN: "t", MCP_OWNER_USER_ID: "dono" };

  const api = await load({ scope: "api-runtime", source: { AUTH_SERVICE_URL: "http://auth:3002" }, environment: { ...STALE, ...secrets } });
  assert.equal(api.AUTH_SERVICE_URL, "http://auth:3002");
  assert.equal(api.API_SERVICE_URL, undefined);
  assert.equal(api.MCP_URL, undefined);

  const mcp = await load({ scope: "mcp-runtime", source: { API_SERVICE_URL: "http://api:3001" }, environment: { ...STALE, ...secrets } });
  assert.equal(mcp.API_SERVICE_URL, "http://api:3001");

  const bare = await load({ scope: "api-runtime", environment: secrets });
  for (const key of ["AUTH_SERVICE_URL", "API_SERVICE_URL", "API_PORT", "WEB_PORT", "AGENT_FILES_DIR"]) {
    assert.equal(bare[key], undefined, key);
  }
});

test("in production the manifest also wins over a variable still in transition", async () => {
  const env = await load({
    scope: "api-runtime",
    source: { AGENT_INJECTION_GUARD: "required" },
    environment: { AGENT_INJECTION_GUARD: "off", AUTH_INTERNAL_SERVICE_KEY: "chave" },
  });

  assert.equal(env.AGENT_INJECTION_GUARD, "required");
});

test("in development addresses and ports come from the project and the worktree file, never from 1Password", async () => {
  const environment = {
    BACKEND_URL: "http://stale.example.test",
    AUTH_PORT: "9",
    AUTH_PASSWORD_EMAIL_LIMIT: "999",
    BRAID_MCP_URL: "http://stale.example.test/mcp",
    ADMIN_PASSWORD: "senha",
    AUTH_KEY_ENCRYPTION_KEY: "kek",
    AUTH_INTERNAL_SERVICE_KEY: "chave",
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
  const environment = { AUTH_KEY_ENCRYPTION_KEY: "do-caminho-antigo", AUTH_INTERNAL_SERVICE_KEY: "k" };

  const env = await load({ scope: "auth-runtime", source: fromSecret, environment });
  assert.equal(env.AUTH_KEY_ENCRYPTION_KEY, "do-secret-novo");

  // Sem o Secret, o caminho antigo continua valendo; sem a chave no caminho antigo, o Secret basta.
  assert.equal((await load({ scope: "auth-runtime", environment })).AUTH_KEY_ENCRYPTION_KEY, "do-caminho-antigo");
  assert.equal((await load({ scope: "auth-runtime", source: fromSecret, environment: { AUTH_INTERNAL_SERVICE_KEY: "k" } })).AUTH_KEY_ENCRYPTION_KEY, "do-secret-novo");

  // A chave do vault so chega pelo Secret do worker: o contrato dele no carregador nao a pede ao 1Password.
  const worker = await load({ scope: "worker-runtime", source: { VAULT_PRIVATE_KEY: "do-secret-novo" } });
  assert.equal(worker.VAULT_PRIVATE_KEY, "do-secret-novo");
});

test("a copia da API e um pedaco da lista do worker, sem a chave do vault nem a do modelo", () => {
  assert.deepEqual(API_COPY, ["FREE_MODEL", "FREE_REQUEST_LIMIT"]);
  assert.deepEqual(API_COPY.filter((name) => !ENVIRONMENTS.worker_prod.includes(name)), []);
});
