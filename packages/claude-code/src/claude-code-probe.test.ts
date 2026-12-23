import { expect, test, vi } from "vitest";
import { claudeCodeEnvFrom } from "./claude-code-env";
import { ClaudeCodeProbe } from "./claude-code-probe";
import type { ClaudeAgentSdk } from "./claude-code-sdk";

type Init = { account?: Record<string, unknown>; models?: Record<string, unknown>[]; commands?: unknown[] };

/** Um Agent SDK falso: cada `query` responde o `initialize` e o `get_settings` dados, sem abrir nenhum processo. */
function fakeSdk(init: () => Promise<Init>, applied?: Record<string, unknown>) {
  const close = vi.fn();
  const query = vi.fn((_input: { options: Record<string, unknown> }) => ({
    initializationResult: init,
    ...(applied ? { getSettings: async () => ({ applied }) } : {}),
    close,
  }));
  return { sdk: async () => ({ query }) as unknown as ClaudeAgentSdk, query, close };
}

const DEV = () => claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", NODE_ENV: "development", BRAID_OWNER_ACCESS_KEY: "bak_chave-do-dono" });
const SUBSCRIBED: Init = {
  account: { subscriptionType: "max", email: "dono@exemplo.com" },
  models: [{ value: "default", displayName: "Default (recommended)" }, { value: "haiku", displayName: "Haiku" }],
  commands: [
    { name: "context", description: "Context", argumentHint: "", builtin: true },
    { name: "login", description: "Sign in", argumentHint: "", builtin: true },
  ],
};

test("com a assinatura: os modelos do claude (o padrao com o nome do app) e os comandos oferecidos, lidos uma vez a cada cinco minutos", async () => {
  let now = 0;
  const { sdk, query, close } = fakeSdk(async () => SUBSCRIBED);
  const probe = new ClaudeCodeProbe(DEV, sdk, () => now);

  const status = await probe.status();
  expect(status).toEqual({
    available: true,
    subscription: "max",
    models: [
      { id: "default", name: "Padrão do Claude Code", efforts: [], fast: false, ultracode: false },
      { id: "haiku", name: "Haiku", efforts: [], fast: false, ultracode: false },
    ],
    commands: [{ name: "context", description: "Context", argumentHint: "", source: "builtin" }],
  });
  expect(close).toHaveBeenCalledOnce();
  // A leitura nao manda mensagem, nao grava sessao e nao roda hooks.
  expect(query.mock.calls[0]?.[0]).toMatchObject({ options: { persistSession: false, allowedTools: [], settings: { disableAllHooks: true } } });

  now += 4 * 60_000;
  await probe.status();
  expect(query).toHaveBeenCalledOnce();
  now += 2 * 60_000;
  await probe.status();
  expect(query).toHaveBeenCalledTimes(2);
});

/** Os modelos como o `claude` os anuncia: os niveis, o Modo rapido e o id completo que cada apelido atende. */
const DECLARED: Init = {
  account: { subscriptionType: "max" },
  models: [
    { value: "big", resolvedModel: "acme-big-2", displayName: "Big", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"], supportsFastMode: true },
    { value: "old", displayName: "Old", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "max"] },
    { value: "tiny", displayName: "Tiny" },
  ],
};

async function declaredModels(applied?: Record<string, unknown>) {
  const status = await new ClaudeCodeProbe(DEV, fakeSdk(async () => DECLARED, applied).sdk).status();
  if (!status.available) throw new Error(status.reason);
  return status.models;
}

test("os niveis, o Modo rapido e o id completo de cada modelo sao os que o claude declara", async () => {
  expect(await declaredModels({ ultracodeAvailable: true })).toEqual([
    { id: "big", name: "Big", resolved: "acme-big-2", efforts: ["low", "medium", "high", "xhigh", "max"], fast: true, ultracode: true },
    { id: "old", name: "Old", efforts: ["low", "medium", "high", "max"], fast: false, ultracode: false },
    { id: "tiny", name: "Tiny", efforts: [], fast: false, ultracode: false },
  ]);
});

test.each([
  ["o claude diz que nao tem (workflows desligados)", { ultracodeAvailable: false }],
  ["um claude que nao responde a pergunta", undefined],
])("sem Ultracode quando %s", async (_case, applied) => {
  expect((await declaredModels(applied)).map((model) => model.ultracode)).toEqual([false, false, false]);
});

test("com chave de API, outro provedor ou sem login o provedor fica desligado", async () => {
  const cases: Init[] = [
    { account: { subscriptionType: "max", apiKeySource: "ANTHROPIC_API_KEY" } },
    { account: { subscriptionType: "max", apiProvider: "bedrock" } },
    { account: {} },
  ];
  for (const init of cases) {
    const probe = new ClaudeCodeProbe(DEV, fakeSdk(async () => init).sdk);
    expect(await probe.status()).toMatchObject({ available: false });
  }
});

test("o claude que nao abre vira o motivo, e a leitura se repete logo", async () => {
  let now = 0;
  const { sdk, query } = fakeSdk(async () => {
    throw new Error("spawn claude ENOENT");
  });
  const probe = new ClaudeCodeProbe(DEV, sdk, () => now);
  expect(await probe.status()).toEqual({ available: false, reason: "Não foi possível abrir o Claude Code: spawn claude ENOENT" });
  now += 31_000;
  await probe.status();
  expect(query).toHaveBeenCalledTimes(2);
});

test("fora de desenvolvimento nem abre o claude", async () => {
  const { sdk, query } = fakeSdk(async () => SUBSCRIBED);
  const probe = new ClaudeCodeProbe(() => claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", NODE_ENV: "production" }), sdk);
  expect(await probe.status()).toMatchObject({ available: false });
  expect(query).not.toHaveBeenCalled();
});
