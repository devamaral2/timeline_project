import { expect, test } from "vitest";
import { setThreadSituationInputSchema, threadDetailSchema, threadPageSchema, threadSchema } from "../schemas";
import { CHOOSABLE_THREAD_SITUATIONS, THREAD_SITUATIONS } from "./thread-situation";

const thread = {
  id: "01H0THREADAAAAAAAAAAAAAAAA",
  kind: "run",
  title: "organize a semana",
  projectId: "01H0PROJECTAAAAAAAAAAAAAAA",
  situation: "awaiting_review",
  schedule: null,
  status: "succeeded",
  phase: null,
  lastRun: { id: "01H0RUNAAAAAAAAAAAAAAAAAAA", kind: "agent", status: "succeeded", phase: null, createdAt: "2026-12-11T12:00:00.000Z", finishedAt: "2026-12-11T12:00:09.000Z" },
  runCount: 1,
  createdAt: "2026-12-11T12:00:00.000Z",
  updatedAt: "2026-12-11T12:00:09.000Z",
};

const rule = { mode: "once", date: "2026-12-20", time: "09:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "", timeZone: "America/Sao_Paulo" };

test("a thread tem projeto e situacao sempre, e o status da ultima execucao", () => {
  expect(threadSchema.parse(thread)).toEqual(thread);
  expect(threadSchema.safeParse({ ...thread, projectId: null }).success).toBe(false);
  expect(threadSchema.safeParse({ ...thread, situation: null }).success).toBe(false);
  expect(threadSchema.safeParse({ ...thread, situation: "archived" }).success).toBe(false);
  for (const situation of THREAD_SITUATIONS) expect(threadSchema.safeParse({ ...thread, situation }).success).toBe(true);
});

test("a thread aguardando resposta mostra o status da ultima execucao, sem mudar a situacao", () => {
  const waiting = {
    ...thread,
    situation: "awaiting_review",
    status: "awaiting_user",
    lastRun: { ...thread.lastRun, status: "awaiting_user", finishedAt: null },
  };
  expect(threadSchema.parse(waiting)).toEqual(waiting);
  expect(threadDetailSchema.safeParse({ ...waiting, runs: [] }).success).toBe(true);
});

test("a rotina que ainda nao disparou nao tem ultima execucao nem status, e leva o agendamento", () => {
  const routine = { ...thread, kind: "routine", situation: "routines", schedule: { mode: "repeat", nextRunAt: "2026-12-14T09:00:00.000Z", awaitingActivation: false }, status: null, phase: null, lastRun: null, runCount: 0 };
  expect(threadSchema.parse(routine)).toEqual(routine);
});

test("a agendada de uma vez e a rotina se distinguem pelo modo do agendamento; o detalhe leva a regra, a instrucao e o agente", () => {
  const once = { ...thread, kind: "routine", situation: "reserved", schedule: { mode: "once", nextRunAt: "2026-12-20T12:00:00.000Z", awaitingActivation: false }, status: null, lastRun: null, runCount: 0 };
  expect(threadSchema.parse(once)).toEqual(once);
  expect(threadSchema.safeParse({ ...once, schedule: { mode: "weekly", nextRunAt: null, awaitingActivation: false } }).success).toBe(false);
  const detail = { ...once, schedule: { ...once.schedule, rule, description: "resuma a semana", agentName: "Resumo" }, runs: [] };
  expect(threadDetailSchema.parse(detail)).toEqual(detail);
  // A lista nao leva a regra: o detalhe a exige.
  expect(threadDetailSchema.safeParse({ ...once, runs: [] }).success).toBe(false);
});

test("o detalhe leva as execucoes, a pagina leva o cursor e a escolha nao inclui Rotinas nem nulo", () => {
  expect(threadDetailSchema.safeParse({ ...thread, runs: [] }).error).toBeUndefined();
  expect(threadDetailSchema.safeParse(thread).success).toBe(false);
  expect(threadPageSchema.parse({ items: [thread], nextCursor: null })).toEqual({ items: [thread], nextCursor: null });
  expect(CHOOSABLE_THREAD_SITUATIONS).not.toContain("routines");
  expect(setThreadSituationInputSchema.parse({ situation: "reserved" })).toEqual({ situation: "reserved" });
  expect(setThreadSituationInputSchema.safeParse({ situation: null }).success).toBe(false);
  expect(setThreadSituationInputSchema.safeParse({ situation: "routines" }).success).toBe(false);
  expect(setThreadSituationInputSchema.safeParse({}).success).toBe(false);
  expect(setThreadSituationInputSchema.safeParse({ situation: "finished", extra: 1 }).success).toBe(false);
});
