import { expect, test, vi } from "vitest";
import { createRuntimeLifecycle } from "./runtime-lifecycle";

/** Um grafo falso que registra a ordem em que cada etapa do lifecycle e chamada. */
function setup(options: { shutdown?: () => Promise<void> } = {}) {
  const calls: string[] = [];
  const resources = {
    registerHandlers: vi.fn(() => calls.push("handlers")),
    agentFiles: {
      start: vi.fn(async () => void calls.push("agent-files:start")),
      stop: vi.fn(() => void calls.push("agent-files:stop")),
    },
    fastify: {
      ready: vi.fn(async () => void calls.push("fastify:ready")),
      close: vi.fn(async () => void calls.push("fastify:close")),
    },
    jobs: {
      start: vi.fn(() => void calls.push("jobs:start")),
      shutdown: vi.fn(async () => {
        calls.push("jobs:shutdown");
        await options.shutdown?.();
      }),
    },
    sweepers: [{
      start: vi.fn(() => void calls.push("deploy-sweeper:start")),
      stop: vi.fn(async () => void calls.push("deploy-sweeper:stop")),
    }],
    database: { close: vi.fn(async () => void calls.push("database:close")) },
  };
  return { calls, resources, lifecycle: createRuntimeLifecycle(resources) };
}

test("o startup registra os handlers, inicia os arquivos, prepara o servidor e so entao comeca o polling", async () => {
  const { calls, lifecycle } = setup();

  await lifecycle.start();

  expect(calls).toEqual(["handlers", "agent-files:start", "fastify:ready", "jobs:start", "deploy-sweeper:start"]);
});

test("o shutdown para o trabalho, espera os jobs ativos e fecha tudo na ordem inversa", async () => {
  let release!: () => void;
  const activeJob = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { calls, lifecycle } = setup({ shutdown: () => activeJob });

  await lifecycle.start();
  const closing = lifecycle.close();

  // O banco so fecha depois de o trabalho ativo terminar.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(calls).toEqual(["handlers", "agent-files:start", "fastify:ready", "jobs:start", "deploy-sweeper:start", "deploy-sweeper:stop", "jobs:shutdown"]);

  release();
  await closing;

  expect(calls.slice(5)).toEqual([
    "deploy-sweeper:stop",
    "jobs:shutdown",
    "agent-files:stop",
    "fastify:close",
    "database:close",
  ]);
});

test("a ponte do WhatsApp comeca depois de tudo, sem segurar o startup, e para antes de o banco fechar", async () => {
  const calls: string[] = [];
  const { resources } = setup();
  const lifecycle = createRuntimeLifecycle({
    ...resources,
    registerHandlers: () => void calls.push("handlers"),
    agentFiles: { start: async () => void calls.push("agent-files:start"), stop: () => void calls.push("agent-files:stop") },
    fastify: { ready: async () => void calls.push("fastify:ready"), close: async () => void calls.push("fastify:close") },
    jobs: { start: () => void calls.push("jobs:start"), shutdown: async () => void calls.push("jobs:shutdown") },
    sweepers: [],
    database: { close: async () => void calls.push("database:close") },
    whatsappBridge: { start: () => void calls.push("whatsapp:start"), stop: async () => void calls.push("whatsapp:stop") },
  });

  await lifecycle.start();
  await lifecycle.close();

  expect(calls).toEqual([
    "handlers", "agent-files:start", "fastify:ready", "jobs:start", "whatsapp:start",
    "whatsapp:stop", "jobs:shutdown", "agent-files:stop", "fastify:close", "database:close",
  ]);
});

test("fechar duas vezes nao repete o shutdown nem fecha o banco de novo", async () => {
  const { resources, lifecycle } = setup();
  await lifecycle.start();

  await Promise.all([lifecycle.close(), lifecycle.close()]);
  await lifecycle.close();

  expect(resources.jobs.shutdown).toHaveBeenCalledTimes(1);
  expect(resources.database.close).toHaveBeenCalledTimes(1);
  expect(resources.fastify.close).toHaveBeenCalledTimes(1);
});

test("a falha de uma etapa nao impede o shutdown das seguintes", async () => {
  const { resources, lifecycle } = setup();
  await lifecycle.start();
  resources.agentFiles.stop.mockImplementation(() => {
    throw new Error("watcher quebrado");
  });

  await expect(lifecycle.close()).rejects.toThrow("watcher quebrado");

  expect(resources.fastify.close).toHaveBeenCalledTimes(1);
  expect(resources.database.close).toHaveBeenCalledTimes(1);
});
