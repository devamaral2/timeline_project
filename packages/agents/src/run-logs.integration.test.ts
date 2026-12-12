import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import type { LogCaps } from "./store-context";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;

const open = (logCaps?: Partial<LogCaps>) => {
  store = new AgentsStore(temp.database, { now: () => new Date(clock), logCaps });
};

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  open();
});
afterEach(() => temp.cleanup());

const newRun = async () => (await store.recordRun({ userId: "u1", kind: "deploy", externalKey: `d-${Math.random()}` })).run;
const chunk = (text: string) => ({ bytes: Buffer.byteLength(text), text });
const append = (runId: string, stream: string, offset: number, text: string, extra: object = {}) =>
  store.runLogs.append({ userId: "u1", runId, stream, offset, ...chunk(text), ...extra });
const read = (runId: string, stream: string, offset = 0) => store.runLogs.read({ runId, stream, offset, userId: "u1" });

describe("o log por fluxo: deslocamento e pedaco idempotente", () => {
  it("anexa no deslocamento recebido, e a leitura devolve os pedacos com a hora de chegada", async () => {
    const run = await newRun();
    clock += 1000;

    expect(await append(run.id, "build", 0, "abc")).toEqual({ outcome: "appended", size: 3 });
    clock += 1000;
    expect(await append(run.id, "build", 3, "defg")).toEqual({ outcome: "appended", size: 7 });

    expect(await read(run.id, "build")).toEqual({
      chunks: [
        { offset: 0, bytes: 3, text: "abc", receivedAt: new Date(clock - 1000) },
        { offset: 3, bytes: 4, text: "defg", receivedAt: new Date(clock) },
      ],
      nextOffset: 7,
      truncated: false,
      removed: false,
    });
    expect((await read(run.id, "build", 3))?.chunks.map((c) => c.text)).toEqual(["defg"]);
  });

  it("repetir um pedaco e ignorado: nada muda e a resposta traz o tamanho que ja se tem", async () => {
    const run = await newRun();
    await append(run.id, "build", 0, "abc");
    await append(run.id, "build", 3, "def");

    expect(await append(run.id, "build", 0, "abc")).toEqual({ outcome: "duplicate", size: 6 });
    expect(await append(run.id, "build", 3, "XYZ")).toEqual({ outcome: "duplicate", size: 6 });

    expect((await read(run.id, "build"))?.chunks.map((c) => c.text)).toEqual(["abc", "def"]);
  });

  it("um pedaco alem do tamanho (buraco) e recusado com o tamanho, e nada e guardado", async () => {
    const run = await newRun();
    await append(run.id, "build", 0, "abc");

    expect(await append(run.id, "build", 10, "xyz")).toEqual({ outcome: "gap", size: 3 });
    expect(await append(run.id, "outro", 5, "xyz")).toEqual({ outcome: "gap", size: 0 });

    expect((await read(run.id, "build"))?.nextOffset).toBe(3);
    expect(await store.runLogs.sizes(run.id)).toEqual({ build: 3 });
  });

  it("o deslocamento conta o arquivo: o NUL sai do texto guardado e o tamanho do texto nao e o do arquivo", async () => {
    const run = await newRun();

    expect(await append(run.id, "build", 0, "a\u0000b\u0000c", { bytes: 100 })).toEqual({ outcome: "appended", size: 100 });
    expect(await append(run.id, "build", 100, "ok")).toEqual({ outcome: "appended", size: 102 });

    const log = await read(run.id, "build");
    expect(log?.chunks[0]).toMatchObject({ offset: 0, bytes: 100, text: "abc" });
    expect(log?.nextOffset).toBe(102);
  });

  it("so o dono escreve e le; execucao que nao existe e unknown", async () => {
    const run = await newRun();

    expect(await store.runLogs.append({ userId: "u2", runId: run.id, stream: "s", offset: 0, ...chunk("x") })).toEqual({ outcome: "unknown", size: 0 });
    expect(await store.runLogs.append({ userId: "u1", runId: "nao-existe", stream: "s", offset: 0, ...chunk("x") })).toEqual({ outcome: "unknown", size: 0 });
    expect(await store.runLogs.read({ runId: run.id, stream: "s", userId: "u2" })).toBeUndefined();
    expect(await read(run.id, "s")).toEqual({ chunks: [], nextOffset: 0, truncated: false, removed: false });
  });

  it("o pedaco conta como sinal de vida da execucao aberta, e nao mexe na encerrada", async () => {
    const run = await newRun();
    clock += 5000;
    await append(run.id, "build", 0, "a");
    expect((await store.runs.get(run.id))?.updatedAt).toEqual(new Date(clock));

    await store.settleRun(run.id, { status: "succeeded" });
    const settledAt = clock;
    clock += 5000;
    await append(run.id, "build", 1, "b");

    expect((await store.runs.get(run.id))?.updatedAt).toEqual(new Date(settledAt));
  });
});

describe("os tetos: o meio sai, o comeco e o fim ficam", () => {
  const caps = { streamBytes: 100, runBytes: 250, headBytes: 20, floorBytes: 40 };

  it("passando do teto da etapa, apaga os pedacos mais antigos do meio e marca truncated, mantendo o primeiro e o ultimo", async () => {
    open(caps);
    const run = await newRun();
    for (let index = 0; index < 10; index++) await append(run.id, "build", index * 20, String(index).repeat(20));

    const log = await read(run.id, "build");

    expect(log?.truncated).toBe(true);
    expect(log?.nextOffset).toBe(200);
    const offsets = log?.chunks.map((c) => c.offset) ?? [];
    expect(offsets[0]).toBe(0);
    expect(offsets.at(-1)).toBe(180);
    expect(offsets.length).toBeLessThanOrEqual(5);
    expect(offsets).toEqual([0, 120, 140, 160, 180]);
    // O que o teto guarda cabe nele: 5 pedacos de 20 bytes.
    const stored = (log?.chunks ?? []).reduce((sum, c) => sum + Buffer.byteLength(c.text), 0);
    expect(stored).toBeLessThanOrEqual(100);
    // Os pedacos guardados seguem lendo por deslocamento.
    expect((await read(run.id, "build", 150))?.chunks.map((c) => c.offset)).toEqual([160, 180]);
    // E o anexo seguinte continua no tamanho recebido, mesmo com o meio apagado.
    expect(await append(run.id, "build", 200, "z")).toEqual({ outcome: "appended", size: 201 });
  });

  it("o teto da execucao soma as etapas, e cada etapa guarda ao menos o piso", async () => {
    open(caps);
    const run = await newRun();
    for (let index = 0; index < 5; index++) await append(run.id, "a", index * 20, "a".repeat(20));
    for (let index = 0; index < 10; index++) await append(run.id, "b", index * 20, "b".repeat(20));

    const a = await read(run.id, "a");
    const b = await read(run.id, "b");

    expect(a?.truncated).toBe(false);
    expect(a?.chunks).toHaveLength(5);
    // `a` guarda 100; sobram 150 de 250 para `b`, que ja estava no teto proprio de 100: nao passa de 100 e guarda o piso.
    expect(b?.truncated).toBe(true);
    const storedB = (b?.chunks ?? []).reduce((sum, c) => sum + Buffer.byteLength(c.text), 0);
    expect(storedB).toBeGreaterThanOrEqual(40);
    expect(storedB).toBeLessThanOrEqual(100);
    expect(b?.chunks[0]?.offset).toBe(0);
    expect(b?.chunks.at(-1)?.offset).toBe(180);
  });

  it("um unico pedaco maior que o teto fica inteiro: o primeiro e o ultimo nunca saem", async () => {
    open(caps);
    const run = await newRun();

    await append(run.id, "build", 0, "x".repeat(500));

    const log = await read(run.id, "build");
    expect(log?.chunks).toHaveLength(1);
    expect(log?.truncated).toBe(false);
  });
});

describe("a retencao: o texto sai, o tamanho recebido fica", () => {
  it("purge apaga o texto de todos os fluxos e marca removed; novos pedacos sao recusados", async () => {
    const run = await newRun();
    await append(run.id, "a", 0, "abc");
    await append(run.id, "b", 0, "defg");
    clock += 1000;

    expect(await store.runLogs.purge(run.id)).toBe(2);

    expect(await read(run.id, "a")).toEqual({ chunks: [], nextOffset: 3, truncated: false, removed: true });
    expect(await store.runLogs.sizes(run.id)).toEqual({ a: 3, b: 4 });
    expect(await append(run.id, "a", 3, "x")).toEqual({ outcome: "removed", size: 3 });
    expect(await store.runLogs.purge(run.id)).toBe(0);
  });

  it("purgeFinishedBefore so alcanca as execucoes encerradas antes do corte", async () => {
    const old = await newRun();
    const recent = await newRun();
    const running = await newRun();
    await append(old.id, "a", 0, "x");
    await append(recent.id, "a", 0, "y");
    await append(running.id, "a", 0, "z");
    await store.settleRun(old.id, { status: "succeeded" });
    clock += 40 * 24 * 3600_000;
    await store.settleRun(recent.id, { status: "failed" });

    const purged = await store.runLogs.purgeFinishedBefore(new Date(clock - 30 * 24 * 3600_000));

    expect(purged).toEqual([old.id]);
    expect((await read(old.id, "a"))?.removed).toBe(true);
    expect((await read(recent.id, "a"))?.removed).toBe(false);
    expect((await read(running.id, "a"))?.removed).toBe(false);
  });
});
