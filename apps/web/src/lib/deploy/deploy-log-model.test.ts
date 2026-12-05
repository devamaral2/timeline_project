import { expect, test } from "vitest";
import type { DeployStepLogChunk } from "@repo/contracts";
import { DEPLOY_LOG_CUT_MARK, deployLogEmptyMessage, deployLogLines, EMPTY_DEPLOY_LOG, isDeployLogLive, keepsReadingDeployLog, mergeDeployLog } from "./deploy-log-model";

const chunk = (offset: number, text: string): DeployStepLogChunk => ({ offset, bytes: new TextEncoder().encode(text).length, text, receivedAt: "2026-12-04T13:00:00.000Z" });

test("os pedaços novos entram no fim, o deslocamento avança e o corte, uma vez visto, fica", () => {
  const first = mergeDeployLog(EMPTY_DEPLOY_LOG, { chunks: [chunk(0, "abc\n")], nextOffset: 4, cut: false, running: true, removed: false });
  const second = mergeDeployLog(first, { chunks: [chunk(4, "def\n")], nextOffset: 8, cut: true, running: true, removed: false });
  const third = mergeDeployLog(second, { chunks: [], nextOffset: 8, cut: false, running: false, removed: false });

  expect(first.nextOffset).toBe(4);
  expect(second.chunks.map((entry) => entry.text)).toEqual(["abc\n", "def\n"]);
  expect(third).toMatchObject({ nextOffset: 8, cut: true });
  expect(third.chunks).toBe(second.chunks);
});

const hhmm = (instant: string) => instant.slice(11, 16);
const chunkAt = (offset: number, text: string, receivedAt: string): DeployStepLogChunk => ({ ...chunk(offset, text), receivedAt });
const T1 = "2026-12-04T13:00:01.000Z";
const T2 = "2026-12-04T13:01:30.000Z";
const T3 = "2026-12-04T13:02:00.000Z";
const ESC = "\u001b";

test("a hora do pedaço fica na primeira linha dele e as outras linhas do pedaço ficam sem hora", () => {
  const lines = deployLogLines([chunkAt(0, "a\nb\n", T1), chunkAt(4, "c\n", T2)], hhmm);

  expect(lines).toEqual([
    { time: "13:00", segments: [{ text: "a", tone: "plain" }] },
    { time: null, segments: [{ text: "b", tone: "plain" }] },
    { time: "13:01", segments: [{ text: "c", tone: "plain" }] },
  ]);
});

test("o \\n final não cria uma linha vazia que ficaria com a hora, mas uma linha em branco no meio vale", () => {
  expect(deployLogLines([chunkAt(0, "a\n", T1)], hhmm)).toHaveLength(1);
  expect(deployLogLines([chunkAt(0, "a\n\nb\n", T1)], hhmm).map((line) => line.segments.map((segment) => segment.text).join(""))).toEqual(["a", "", "b"]);
  expect(deployLogLines([chunkAt(0, "\nb\n", T1)], hhmm)[0]).toEqual({ time: "13:00", segments: [] });
  expect(deployLogLines([], hhmm)).toEqual([]);
});

test("um pedaço que começa no meio de uma linha continua a linha aberta e não ganha hora própria", () => {
  const lines = deployLogLines([chunkAt(0, "linha comp", T1), chunkAt(10, "rida\nseguinte\n", T2)], hhmm);

  expect(lines).toEqual([
    { time: "13:00", segments: [{ text: "linha comprida", tone: "plain" }] },
    { time: null, segments: [{ text: "seguinte", tone: "plain" }] },
  ]);
});

test("a linha ainda sem quebra aparece, com a hora do pedaço onde começou", () => {
  expect(deployLogLines([chunkAt(0, "a\nparcial", T1)], hhmm)).toEqual([
    { time: "13:00", segments: [{ text: "a", tone: "plain" }] },
    { time: null, segments: [{ text: "parcial", tone: "plain" }] },
  ]);
});

test("a cor escolhida num pedaço continua no seguinte", () => {
  const lines = deployLogLines([chunkAt(0, `${ESC}[31mfalhou\n`, T1), chunkAt(11, "ainda falha\n", T2)], hhmm);

  expect(lines.map((line) => line.segments)).toEqual([[{ text: "falhou", tone: "failure" }], [{ text: "ainda falha", tone: "failure" }]]);
});

test("um escape partido entre dois pedaços não deixa resto no texto", () => {
  const lines = deployLogLines([chunkAt(0, `ok ${ESC}[3`, T1), chunkAt(6, "2mverde\n", T2)], hhmm);

  expect(lines).toEqual([{ time: "13:00", segments: [{ text: "ok ", tone: "plain" }, { text: "verde", tone: "success" }] }]);
});

test("uma linha pode misturar tons, e o retorno de carro deixa só o último trecho (barra de progresso)", () => {
  const lines = deployLogLines([chunkAt(0, `${ESC}[32m✓${ESC}[0m passou ${ESC}[2m12 ms${ESC}[0m\n10%\r50%\r100%\n`, T1)], hhmm);

  expect(lines[0]?.segments).toEqual([{ text: "✓", tone: "success" }, { text: " passou ", tone: "plain" }, { text: "12 ms", tone: "dim" }]);
  expect(lines[1]).toEqual({ time: null, segments: [{ text: "100%", tone: "plain" }] });
});

test("onde o deslocamento salta (o teto cortou o meio) entra a linha de corte, sem hora, e a cor volta ao padrão", () => {
  const lines = deployLogLines([chunkAt(0, `${ESC}[31mfim do começo\n`, T1), chunkAt(500, "retomada\n", T3)], hhmm);

  expect(lines).toEqual([
    { time: "13:00", segments: [{ text: "fim do começo", tone: "failure" }] },
    { time: null, cut: true, segments: [{ text: DEPLOY_LOG_CUT_MARK, tone: "dim" }] },
    { time: "13:02", segments: [{ text: "retomada", tone: "plain" }] },
  ]);
});

test("a linha parcial antes do corte fecha, e o corte não aparece antes do primeiro texto", () => {
  expect(deployLogLines([chunkAt(0, "sem quebra", T1), chunkAt(500, "fim", T2)], hhmm).map((line) => line.time)).toEqual(["13:00", null, "13:01"]);
  expect(deployLogLines([chunkAt(500, "so o fim\n", T1)], hhmm)).toEqual([{ time: "13:00", segments: [{ text: "so o fim", tone: "plain" }] }]);
});

test("o salto de deslocamento é detectado pelos bytes, não pelas linhas visíveis: um prefixo só de escapes também recebe o corte e a cor volta ao padrão", () => {
  const lines = deployLogLines([chunkAt(0, `${ESC}[31m`, T1), chunkAt(10, "OK\n", T2)], hhmm);

  expect(lines).toEqual([
    { time: null, cut: true, segments: [{ text: DEPLOY_LOG_CUT_MARK, tone: "dim" }] },
    { time: "13:01", segments: [{ text: "OK", tone: "plain" }] },
  ]);
  // Contíguos, a cor continua.
  expect(deployLogLines([chunkAt(0, `${ESC}[31m`, T1), chunkAt(5, "OK\n", T2)], hhmm)[0]?.segments).toEqual([{ text: "OK", tone: "failure" }]);
});

test("a mensagem do log sem texto depende do estado da etapa: na fila, pulada com a nota, rodando e já terminada", () => {
  expect(deployLogEmptyMessage({ state: "pending", note: null })).toBe("Sem log ainda. A etapa começa quando a anterior terminar.");
  expect(deployLogEmptyMessage({ state: "skipped", note: "O unit falhou" })).toBe("O unit falhou");
  expect(deployLogEmptyMessage({ state: "skipped", note: null })).toBe("Etapa pulada.");
  expect(deployLogEmptyMessage({ state: "skipped", note: "" })).toBe("Etapa pulada.");
  expect(deployLogEmptyMessage({ state: "running", note: null })).toBe("Sem log ainda.");
  expect(deployLogEmptyMessage({ state: "passed", note: null })).toBe("Sem log ainda.");
  expect(deployLogEmptyMessage({ state: "failed", note: "falhou" })).toBe("Sem log ainda.");
});

test("o log só está ao vivo enquanto a etapa roda e a última leitura não disse o contrário", () => {
  expect(isDeployLogLive({ state: "running" }, null)).toBe(true);
  expect(isDeployLogLive({ state: "running" }, true)).toBe(true);
  expect(isDeployLogLive({ state: "running" }, false)).toBe(false);
  expect(isDeployLogLive({ state: "passed" }, true)).toBe(false);
  expect(isDeployLogLive({ state: "pending" }, null)).toBe(false);
});

test("segue lendo enquanto a etapa roda, e depois dela até ler o que o instantâneo declara", () => {
  const state = { ...EMPTY_DEPLOY_LOG, nextOffset: 10 };

  expect(keepsReadingDeployLog({ state: "running", logBytes: 0 }, state, false)).toBe(true);
  expect(keepsReadingDeployLog({ state: "passed", logBytes: 10 }, state, true)).toBe(true);
  expect(keepsReadingDeployLog({ state: "passed", logBytes: 25 }, state, false)).toBe(true);
  expect(keepsReadingDeployLog({ state: "passed", logBytes: 10 }, state, false)).toBe(false);
  expect(keepsReadingDeployLog({ state: "pending", logBytes: 0 }, EMPTY_DEPLOY_LOG, false)).toBe(false);
});

test("o log removido pela retenção fica removido e a tela não segue lendo", () => {
  const removed = mergeDeployLog(EMPTY_DEPLOY_LOG, { chunks: [], nextOffset: 30, cut: false, running: false, removed: true });

  expect(removed).toMatchObject({ removed: true, nextOffset: 30 });
  expect(keepsReadingDeployLog({ state: "passed", logBytes: 50 }, removed, true)).toBe(false);
  expect(keepsReadingDeployLog({ state: "running", logBytes: 0 }, removed, true)).toBe(false);
});
