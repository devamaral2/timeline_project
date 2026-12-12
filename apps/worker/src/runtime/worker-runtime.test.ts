import { describe, expect, test } from "vitest";
import { createWorkerRuntime, type WorkerContext, type WorkerFeature } from "./worker-runtime";

/** Uma feature que so conta o que lhe aconteceu, na ordem global. */
function feature(name: string, trail: string[], options: { failOnStop?: boolean; failOnStart?: boolean } = {}): WorkerFeature {
  return {
    name,
    async start() {
      trail.push(`start ${name}`);
      if (options.failOnStart) throw new Error(`${name} nao subiu`);
    },
    async stop() {
      trail.push(`stop ${name}`);
      if (options.failOnStop) throw new Error(`${name} nao parou`);
    },
  };
}
const context = (name: WorkerContext["name"], features: WorkerFeature[]): WorkerContext => ({ name, features });
const quiet = { warn() {}, error() {} };

describe("o ciclo de vida do worker", () => {
  test("sobe os contextos na ordem e para na ordem inversa, e so entao fecha os bancos", async () => {
    const trail: string[] = [];
    const runtime = createWorkerRuntime({
      contexts: [context("agents", [feature("jobs", trail)]), context("domain", [feature("a", trail), feature("b", trail)])],
      databases: [{ close: () => void trail.push("close db") }],
      logger: quiet,
    });

    await runtime.start();
    await runtime.close();

    expect(trail).toEqual(["start jobs", "start a", "start b", "stop b", "stop a", "stop jobs", "close db"]);
  });

  test("o que falha ao parar nao deixa as outras features sem parar, nem o banco aberto", async () => {
    const trail: string[] = [];
    const runtime = createWorkerRuntime({
      contexts: [context("agents", [feature("jobs", trail)]), context("domain", [feature("a", trail, { failOnStop: true })])],
      databases: [{ close: () => void trail.push("close db") }],
      logger: quiet,
    });
    await runtime.start();

    await expect(runtime.close()).rejects.toThrow(/a nao parou/);

    expect(trail).toEqual(["start jobs", "start a", "stop a", "stop jobs", "close db"]);
  });

  test("uma feature que nao sobe derruba a subida, e o que ja subiu e parado e o banco fechado", async () => {
    const trail: string[] = [];
    const runtime = createWorkerRuntime({
      contexts: [context("agents", [feature("jobs", trail)]), context("domain", [feature("a", trail, { failOnStart: true })])],
      databases: [{ close: () => void trail.push("close db") }],
      logger: quiet,
    });

    await expect(runtime.start()).rejects.toThrow(/a nao subiu/);

    expect(trail).toEqual(["start jobs", "start a", "stop a", "stop jobs", "close db"]);
  });

  test("close e idempotente: duas chamadas param e fecham uma vez so", async () => {
    const trail: string[] = [];
    const runtime = createWorkerRuntime({
      contexts: [context("domain", [feature("a", trail)])],
      databases: [{ close: () => void trail.push("close db") }],
      logger: quiet,
    });
    await runtime.start();

    await Promise.all([runtime.close(), runtime.close()]);

    expect(trail).toEqual(["start a", "stop a", "close db"]);
  });
});
