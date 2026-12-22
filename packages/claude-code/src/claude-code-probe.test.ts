import { expect, test, vi } from "vitest";
import { claudeCodeEnvFrom } from "./claude-code-env";
import { ClaudeCodeProbe } from "./claude-code-probe";
import type { ClaudeAgentSdk } from "./claude-code-sdk";

type Init = { account?: Record<string, unknown>; models?: { value: string; displayName?: string }[]; commands?: unknown[] };

/** Um Agent SDK falso: cada `query` responde o `initialize` dado, sem abrir nenhum processo. */
function fakeSdk(init: () => Promise<Init>) {
  const close = vi.fn();
  const query = vi.fn((_input: { options: Record<string, unknown> }) => ({ initializationResult: init, close }));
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
    models: [{ id: "default", name: "Padrão do Claude Code" }, { id: "haiku", name: "Haiku" }],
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
