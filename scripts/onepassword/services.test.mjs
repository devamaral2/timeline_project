// O ambiente de cada processo do `pnpm dev` (#457): so a propria lista do 1Password mais a configuracao versionada, e nenhum
// par de acesso.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { READABLE_NAMES, VERSIONED_NAMES } from "./environments.mjs";
import { loadOnePasswordEnvironment } from "./loader.mjs";
import { DEV_SERVICES, serviceEnv } from "./services.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const PAIRS = ["", "AUTH_", "WORKER_", "TRANSCRIBER_", "PIPELINE_", "OUTRO_"].flatMap((prefix) => [
  `${prefix}OP_SERVICE_ACCOUNT_TOKEN`, `${prefix}OP_ENVIRONMENT_ID`,
]);
const VERSIONED = [...VERSIONED_NAMES, "PATH", "HOME", "WORKTREE_SLUG", "MCP_PORT", "AGENT_BOX_PORT", "VAULT_PUBLIC_KEY"];
/** O que sai do carregador antes do filtro: tudo o que se le do 1Password, os pares e a configuracao. */
const everything = () => Object.fromEntries([...VERSIONED, ...PAIRS, ...READABLE_NAMES].map((name) => [name, process.env[name] ?? "x"]));

const EXPECTED = {
  web: [],
  api: [
    "AGENT_CONFIG_OWNER_USER_ID", "ANTHROPIC_API_KEY", "AUTH_INTERNAL_SERVICE_KEY", "COMPOSIO_API_KEY", "FREE_MODEL",
    "FREE_REQUEST_LIMIT", "MCP_OWNER_USER_ID", "MCP_TOKEN", "OPENAI_API_KEY", "OPENROUTER_API_KEY",
  ],
  auth: ["ADMIN_PASSWORD", "AUTH_INTERNAL_SERVICE_KEY", "AUTH_KEY_ENCRYPTION_KEY", "BOX_CONTROLLER_TOKEN"],
  worker: [
    "AGENT_BOX_MASTER_SECRET", "AGENT_CONFIG_OWNER_USER_ID", "AGENT_INJECTION_GUARD", "AGENT_LLM_MODEL", "AGENT_LLM_PROVIDER",
    "AGENT_RUN_TOKEN_SECRET", "AI_MEMORY_URL", "ANTHROPIC_API_KEY", "BONSAI_TOKEN", "BONSAI_URL", "BRAID_MCP_TOKEN",
    "COMPOSIO_API_KEY", "EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "FREE_MODEL", "FREE_MODEL_API_KEY",
    "FREE_REQUEST_LIMIT", "GITHUB_MCP_TOKEN", "MCP_OWNER_USER_ID", "MCP_TOKEN", "OPENAI_API_KEY", "OPENROUTER_API_KEY",
    "VAULT_PRIVATE_KEY",
  ],
  mcp: ["AGENT_RUN_TOKEN_SECRET", "AUTH_INTERNAL_SERVICE_KEY", "MCP_OWNER_USER_ID", "MCP_TOKEN"],
  "agent-box": ["AGENT_BOX_MASTER_SECRET", "MCP_OWNER_USER_ID"],
};

test("cada processo recebe so a propria lista do 1Password, a configuracao versionada e nenhum par de acesso", () => {
  assert.deepEqual(Object.keys(DEV_SERVICES).sort(), Object.keys(EXPECTED).sort());
  for (const [service, expected] of Object.entries(EXPECTED)) {
    const env = serviceEnv(service, everything());
    assert.deepEqual(Object.keys(env).filter((name) => READABLE_NAMES.has(name)).sort(), expected, service);
    assert.deepEqual(Object.keys(env).filter((name) => PAIRS.includes(name)), [], service);
    for (const name of VERSIONED) assert.ok(name in env, `${service}: ${name}`);
  }
});

test("API, web e MCP nao recebem segredo de auth_dev nem de worker_dev", () => {
  for (const service of ["api", "web", "mcp"]) {
    const env = serviceEnv(service, everything());
    for (const name of ["AUTH_KEY_ENCRYPTION_KEY", "ADMIN_PASSWORD", "VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY"]) {
      assert.equal(env[name], undefined, `${service}: ${name}`);
    }
  }
});

test("um servico desconhecido e recusado", () => {
  assert.throws(() => serviceEnv("outro", {}), /servico desconhecido/);
});

test("o processo que o service.mjs sobe recebe o mesmo ambiente filtrado", () => {
  for (const service of Object.keys(EXPECTED)) {
    const run = spawnSync(
      process.execPath,
      [join(here, "service.mjs"), service, process.execPath, "-e", "console.log(JSON.stringify(Object.keys(process.env)))"],
      { encoding: "utf8", env: { ...everything(), PATH: process.env.PATH } },
    );
    assert.equal(run.status, 0, run.stderr);
    const names = JSON.parse(run.stdout);
    assert.deepEqual(names.filter((name) => READABLE_NAMES.has(name)).sort(), EXPECTED[service], service);
    assert.deepEqual(names.filter((name) => PAIRS.includes(name)), [], service);
  }
});

test("o service.mjs sai como o filho saiu", () => {
  const run = spawnSync(process.execPath, [join(here, "service.mjs"), "web", process.execPath, "-e", "process.exit(7)"]);
  assert.equal(run.status, 7);
});

test("o dev de cada app passa pelo filtro do proprio servico", () => {
  for (const service of Object.keys(EXPECTED)) {
    const { scripts } = JSON.parse(readFileSync(join(root, "apps", service, "package.json"), "utf8"));
    assert.match(scripts.dev, new RegExp(`^node ../../scripts/onepassword/service\\.mjs ${service} `), service);
  }
});

test("nenhum app pede ao turbo o par de acesso", () => {
  for (const service of Object.keys(EXPECTED)) {
    let config = "";
    try {
      config = readFileSync(join(root, "apps", service, "turbo.json"), "utf8");
    } catch {
      // Sem turbo.json proprio.
    }
    assert.doesNotMatch(config, /OP_(SERVICE_ACCOUNT_TOKEN|ENVIRONMENT_ID)/, service);
  }
});

test("o turbo entrega cada segredo de auth_dev, de worker_dev e a raiz da tela so ao dev do app que o usa", () => {
  const json = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
  const { globalEnv, globalPassThroughEnv = [] } = json("turbo.json");
  const passedTo = (app) => {
    try {
      return json(`apps/${app}/turbo.json`).tasks.dev.passThroughEnv;
    } catch {
      return [];
    }
  };
  // Pelo `globalEnv` um segredo chegaria a todo processo do turbo, inclusive builds e os outros apps. ADMIN_PASSWORD nao vai a
  // tarefa nenhuma: so os scripts que criam o admin e o link de login a usam, pelo `exec.mjs`.
  const owners = {
    AUTH_KEY_ENCRYPTION_KEY: ["auth"],
    ADMIN_PASSWORD: [],
    VAULT_PRIVATE_KEY: ["worker"],
    FREE_MODEL_API_KEY: ["worker"],
    FREE_REQUEST_LIMIT: ["api", "worker"],
    // A raiz da tela (ADR 0065), que o carregador deriva: so a API abre a tela de alguem.
    AGENT_SCREEN_ROOT_SECRET: ["api"],
  };
  for (const [name, apps] of Object.entries(owners)) {
    assert.ok(![...globalEnv, ...globalPassThroughEnv].includes(name), name);
    assert.deepEqual(Object.keys(EXPECTED).filter((app) => passedTo(app).includes(name)).sort(), apps, name);
  }
  // Nao e segredo.
  assert.ok(globalEnv.includes("FREE_MODEL"));
});

test("do 1Password ate o processo: o que o Environment tem fora da lista dele nao chega a ninguem", async () => {
  const environments = {
    antigo: { AUTH_INTERNAL_SERVICE_KEY: "interna", OPENROUTER_API_KEY: "openrouter" },
    auth: { AUTH_KEY_ENCRYPTION_KEY: "kek", ADMIN_PASSWORD: "senha", SOBRA_DO_AUTH: "1", EXA_API_KEY: "fora-de-auth_dev" },
    worker: { VAULT_PRIVATE_KEY: "vault", FREE_MODEL: "modelo", FREE_REQUEST_LIMIT: "20", SOBRA_DO_WORKER: "1" },
  };
  const createClient = async (token) => ({
    environments: {
      listSecrets: async () => Object.entries(environments[token]).map(([name, value]) => ({ name, value, concealed: true })),
    },
  });
  const source = {
    OP_SERVICE_ACCOUNT_TOKEN: "antigo", OP_ENVIRONMENT_ID: "1",
    AUTH_OP_SERVICE_ACCOUNT_TOKEN: "auth", AUTH_OP_ENVIRONMENT_ID: "2",
    WORKER_OP_SERVICE_ACCOUNT_TOKEN: "worker", WORKER_OP_ENVIRONMENT_ID: "3",
  };
  const { env } = await loadOnePasswordEnvironment(source, { createClient, localOverrides: {} });

  for (const service of Object.keys(EXPECTED)) {
    const own = serviceEnv(service, env);
    for (const name of ["SOBRA_DO_AUTH", "SOBRA_DO_WORKER", "EXA_API_KEY"]) assert.equal(own[name], undefined, `${service}: ${name}`);
    assert.deepEqual(Object.keys(own).filter((name) => name.includes("OP_")), [], service);
  }
  assert.equal(serviceEnv("auth", env).AUTH_KEY_ENCRYPTION_KEY, "kek");
  assert.equal(serviceEnv("worker", env).VAULT_PRIVATE_KEY, "vault");
  assert.equal(serviceEnv("api", env).FREE_REQUEST_LIMIT, "20");
  assert.equal(serviceEnv("api", env).VAULT_PRIVATE_KEY, undefined);
});
