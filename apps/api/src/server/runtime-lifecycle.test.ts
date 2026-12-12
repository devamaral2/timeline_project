import { expect, test, vi } from "vitest";
import { createRuntimeLifecycle } from "./runtime-lifecycle";

/** Um grafo falso que registra a ordem em que cada etapa do lifecycle e chamada. */
function setup() {
  const calls: string[] = [];
  const resources = {
    agentFiles: {
      start: vi.fn(async () => void calls.push("agent-files:start")),
      stop: vi.fn(() => void calls.push("agent-files:stop")),
    },
    fastify: {
      ready: vi.fn(async () => void calls.push("fastify:ready")),
      close: vi.fn(async () => void calls.push("fastify:close")),
    },
    database: { close: vi.fn(async () => void calls.push("database:close")) },
  };
  return { calls, resources, lifecycle: createRuntimeLifecycle(resources) };
}

test("o startup inicia os arquivos e prepara o servidor", async () => {
  const { calls, lifecycle } = setup();

  await lifecycle.start();

  expect(calls).toEqual(["agent-files:start", "fastify:ready"]);
});

test("o shutdown fecha tudo na ordem inversa: os arquivos, o servidor e so entao o banco", async () => {
  const { calls, lifecycle } = setup();

  await lifecycle.start();
  await lifecycle.close();

  expect(calls.slice(2)).toEqual(["agent-files:stop", "fastify:close", "database:close"]);
});

test("fechar duas vezes nao fecha o banco de novo", async () => {
  const { resources, lifecycle } = setup();
  await lifecycle.start();

  await Promise.all([lifecycle.close(), lifecycle.close()]);
  await lifecycle.close();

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
