import { expect, test } from "vitest";
import type { DeployStepLogChunk } from "@repo/contracts";
import { DEPLOY_LOG_CUT_MARK, deployLogText, EMPTY_DEPLOY_LOG, keepsReadingDeployLog, mergeDeployLog } from "./deploy-log-model";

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

test("o texto é a junção dos pedaços, com o aviso do corte onde o deslocamento salta", () => {
  expect(deployLogText([chunk(0, "um\n"), chunk(3, "dois\n")])).toBe("um\ndois\n");
  expect(deployLogText([chunk(0, "um\n"), chunk(500, "fim\n")])).toBe(`um\n${DEPLOY_LOG_CUT_MARK}\nfim\n`);
  expect(deployLogText([chunk(0, "sem quebra"), chunk(500, "fim")])).toBe(`sem quebra\n${DEPLOY_LOG_CUT_MARK}\nfim`);
  expect(deployLogText([chunk(500, "so o fim")])).toBe("so o fim");
  expect(deployLogText([])).toBe("");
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
