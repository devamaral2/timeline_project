import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, markTranscriptionPlaced, openAgentsDatabase, openTranscriptionRun, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createPlacingRunsFeature, PLACING_STALE_AFTER_MS } from "./placing-runs";

/**
 * A janela de queda da ordem da D11 (#354) no pedido de transcricao: a execucao nasce em `placing` antes do documento, e uma
 * queda entre os dois a deixa na fila sem dono. A varredura do worker a cancela; a que espera o servico local, nao.
 */

const MINUTE = 60_000;
const VIDEO = { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", videoId: "dQw4w9WgXcQ", day: "2026-12-12" };
let dir: string;
let store: AgentsStore;
const quiet = { warn() {}, error() {} };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "worker-placing-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  store = new AgentsStore(openUpToDateAgentsDatabase(path));
});
afterEach(() => {
  store.database.close();
  rmSync(dir, { recursive: true, force: true });
});

const reload = async (id: string) => {
  const run = await store.runs.get(id);
  if (!run) throw new Error("run not found");
  return run;
};
const until = async (check: () => Promise<boolean>, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("a condicao nao veio a tempo");
};
const sweeping = (clock?: () => Date) => createPlacingRunsFeature({ store, logger: quiet, intervalMs: 10, clock });

test("a execucao parada em placing por 10 minutos (queda antes do documento) sai da fila e o job some", async () => {
  const { run } = await openTranscriptionRun(store, "u", VIDEO);
  const feature = sweeping(() => new Date(Date.now() + PLACING_STALE_AFTER_MS + MINUTE));

  await feature.start();
  try {
    await until(async () => (await reload(run.id)).status === "cancelled");
  } finally {
    await feature.stop();
  }

  expect(await store.jobs.forRun(run.id)).toMatchObject({ status: "cancelled" });
  // O pedido repetido depois abre a execucao seguinte do mesmo video no dia.
  const next = await openTranscriptionRun(store, "u", VIDEO);
  expect(next.created).toBe(true);
  expect(next.run.externalKey).toBe("2026-12-12:dQw4w9WgXcQ:2");
});

test("a execucao recem-aberta, a que espera o servico local ha horas e a ja entregue ficam como estao", async () => {
  const fresh = (await openTranscriptionRun(store, "u", VIDEO)).run;
  const waiting = (await openTranscriptionRun(store, "u", { ...VIDEO, videoId: "aaaaaaaaaaa" })).run;
  await markTranscriptionPlaced(store, "u", waiting.id, { readingTaskId: "t", artifactId: "a" });
  const feature = sweeping();

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await feature.stop();
  expect(await reload(fresh.id)).toMatchObject({ status: "queued", phase: "placing" });

  const late = sweeping(() => new Date(Date.now() + 5 * 60 * MINUTE));
  await late.start();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await late.stop();
  expect(await reload(waiting.id)).toMatchObject({ status: "queued", phase: "awaiting_transcription" });
});

test("mais de 200 pedidos esperando o servico local nao seguram a execucao parada em placing", async () => {
  // As execucoes que esperam o servico local sao as mais antigas e enchem a primeira pagina de `listIdle`.
  for (let index = 0; index < 205; index += 1) {
    // Cada pessoa tem um teto de pedidos em andamento: sao varias.
    const user = `u${Math.floor(index / 10)}`;
    const { run } = await openTranscriptionRun(store, user, { ...VIDEO, videoId: `v${String(index).padStart(10, "0")}` });
    await markTranscriptionPlaced(store, user, run.id, { readingTaskId: "t", artifactId: `a${index}` });
  }
  const stuck = (await openTranscriptionRun(store, "u", { ...VIDEO, videoId: "zzzzzzzzzzz" })).run;
  const feature = sweeping(() => new Date(Date.now() + PLACING_STALE_AFTER_MS + MINUTE));

  await feature.start();
  try {
    await until(async () => (await reload(stuck.id)).status === "cancelled");
  } finally {
    await feature.stop();
  }
});
