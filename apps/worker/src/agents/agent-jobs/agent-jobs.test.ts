import { existsSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTempAgentsStore, type TempAgentsStore } from "@repo/agents/store/testing";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createAgentJobsFeature } from "./agent-jobs";

/**
 * O sinal de vida do laco de jobs (#453): o worker nao escuta porta, entao a sonda do pod olha a idade de um arquivo que o
 * laco renova a cada rodada completa. Processo de pe com o laco parado tem de ficar sem sinal.
 */

let dir: string;
let file: string;
let temp: TempAgentsStore;
const warnings: string[] = [];
const logger = { warn: (message: string) => warnings.push(message), error: (message: string) => warnings.push(message) };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "worker-alive-"));
  file = join(dir, "alive");
  temp = openTempAgentsStore();
  warnings.length = 0;
});
afterEach(() => {
  temp.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check: () => boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(10);
  }
  throw new Error("a condicao nao veio a tempo");
};

/** Envelhece o arquivo: a sonda o daria por parado; so uma rodada nova o renova. */
const age = () => {
  const old = new Date(Date.now() - 10 * 60_000);
  utimesSync(file, old, old);
};
const isFresh = () => existsSync(file) && Date.now() - statSync(file).mtimeMs < 60_000;

describe("o sinal de vida do laco", () => {
  test("e renovado a cada rodada completa, mesmo sem job nenhum", async () => {
    const feature = createAgentJobsFeature({ store: temp.store, logger, pollMs: 10, handlers: {}, aliveFile: file });
    await feature.start();
    try {
      await until(isFresh);
      age();
      await until(isFresh);
    } finally {
      await feature.stop();
    }
  });

  // Uma execucao de agente dura mais que o prazo da sonda: se a rodada esperasse o handler, o kubelet reiniciaria o worker
  // no meio dela, toda vez.
  test("continua sendo renovado enquanto um job longo roda", async () => {
    await temp.store.enqueueRun({ userId: "u1", kind: "longo" });
    let started = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handlers = {
      longo: async () => {
        started = true;
        await gate;
        return "ok";
      },
    };
    const feature = createAgentJobsFeature({ store: temp.store, logger, pollMs: 10, handlers, aliveFile: file });
    await feature.start();
    try {
      await until(() => started);
      age();
      await until(isFresh);
    } finally {
      release();
      await feature.stop();
    }
  });

  test("para quando a rodada trava, com o processo e o timer de pe", async () => {
    let hang = false;
    const claim = temp.store.jobs.claim.bind(temp.store.jobs);
    temp.store.jobs.claim = (...args) => (hang ? new Promise<never>(() => {}) : claim(...args));
    const feature = createAgentJobsFeature({ store: temp.store, logger, pollMs: 10, handlers: {}, aliveFile: file });
    await feature.start();
    await until(isFresh);

    hang = true;
    await sleep(50);
    age();
    await sleep(100);

    expect(isFresh()).toBe(false);
    // A rodada travada nunca volta: `stop` a esperaria para sempre; o teste so larga o laco.
  });

  test("para quando a rodada falha, e o aviso sai no log", async () => {
    temp.store.jobs.claim = () => Promise.reject(new Error("database is locked"));
    const feature = createAgentJobsFeature({ store: temp.store, logger, pollMs: 10, handlers: { demo: async () => "ok" }, aliveFile: file });
    await feature.start();
    try {
      await sleep(100);

      expect(existsSync(file)).toBe(false);
      expect(warnings.join("\n")).toContain("database is locked");
    } finally {
      await feature.stop();
    }
  });

  test("um arquivo que sobrou de antes nao vale: a subida o apaga antes da primeira rodada", async () => {
    writeFileSync(file, "");
    temp.store.jobs.recover = () => new Promise<never>(() => {});
    const feature = createAgentJobsFeature({ store: temp.store, logger, pollMs: 10, handlers: {}, aliveFile: file });

    await feature.start();

    expect(existsSync(file)).toBe(false);
  });
});
