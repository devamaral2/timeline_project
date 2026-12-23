import { expect, test } from "vitest";
import type { AgentRunRecord } from "../agent-runs/agent-runtime-client";
import type { ThreadRecord, ThreadStore } from "./thread-store";
import { taskSituationOfThread, threadSituationOf, ThreadsService } from "./threads.service";

const actor = { userId: "u1" };
const at = new Date("2026-12-13T12:00:00Z");

const waitingRun = {
  id: "r1", userId: "u1", kind: "chat-turn", status: "awaiting_user", prompt: "oi", projectId: "p1", result: null, error: null,
  createdAt: at, startedAt: at, finishedAt: null, phase: null, conversationId: "c1", threadId: "c1", meta: {},
} satisfies AgentRunRecord;

const thread: ThreadRecord = {
  id: "c1", userId: "u1", kind: "chat", title: "Conversa", projectId: "p1", situation: "awaiting_review", schedule: null,
  lastRun: { id: "r1", kind: "chat-turn", status: "awaiting_user", phase: null, createdAt: at, finishedAt: null },
  runCount: 1, createdAt: at, lastActivityAt: at,
};

const store = {
  list: async () => ({ items: [thread], nextCursor: null }),
  get: async () => thread,
  runs: async () => [waitingRun],
} as unknown as ThreadStore;

const service = new ThreadsService(store, async () => "p-default");

test("a situacao da thread na linguagem do detalhe da execucao: Finalizada e Rotinas leem-se como Revisada, e Revisada grava Finalizadas", () => {
  expect(taskSituationOfThread("awaiting_review")).toBe("to_review");
  expect(taskSituationOfThread("reserved")).toBe("bookmarked");
  expect(["finished", "routines"].map((situation) => taskSituationOfThread(situation as never))).toEqual(["reviewed", "reviewed"]);
  expect([threadSituationOf("to_review"), threadSituationOf("bookmarked"), threadSituationOf("reviewed")]).toEqual(["awaiting_review", "reserved", "finished"]);
});

test("as rotas da thread devolvem Aguardando resposta como e, sem mexer na situacao da pessoa", async () => {
  const page = await service.list({}, actor);
  expect(page.items[0]).toMatchObject({ status: "awaiting_user", situation: "awaiting_review", lastRun: { status: "awaiting_user", finishedAt: null } });

  const detail = await service.get("c1", actor);
  expect(detail).toMatchObject({ status: "awaiting_user", situation: "awaiting_review" });
  expect(detail.runs.map((run) => run.status)).toEqual(["awaiting_user"]);
});

const rule = { mode: "repeat", date: "2026-12-13", time: "09:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "", timeZone: "America/Sao_Paulo" };
const scheduled: ThreadRecord = {
  ...thread,
  id: "a1",
  kind: "routine",
  situation: "routines",
  schedule: { agentName: "Resumo", instruction: "resuma o dia", rule, nextRunAt: new Date("2026-12-14T12:00:00Z"), awaitingActivation: false },
  lastRun: null,
  runCount: 0,
};

function serviceOf(record: ThreadRecord) {
  const writes: unknown[] = [];
  const threads = {
    list: async () => ({ items: [record], nextCursor: null }),
    get: async () => record,
    runs: async () => [],
    setSituation: async (_userId: string, _id: string, situation: string) => {
      if (record.schedule !== null) return "scheduled";
      writes.push(situation);
      return { ...record, situation };
    },
  } as unknown as ThreadStore;
  return { service: new ThreadsService(threads, async () => "p-default"), writes };
}

test("a thread leva o agendamento: so o modo e o proximo disparo na lista, e a regra, a instrucao e o agente no detalhe", async () => {
  const { service: scheduledService } = serviceOf(scheduled);

  const page = await scheduledService.list({}, actor);
  expect(page.items[0]?.schedule).toEqual({ mode: "repeat", nextRunAt: "2026-12-14T12:00:00.000Z", awaitingActivation: false });
  expect(await scheduledService.get("a1", actor)).toMatchObject({
    schedule: { mode: "repeat", nextRunAt: "2026-12-14T12:00:00.000Z", awaitingActivation: false, rule, description: "resuma o dia", agentName: "Resumo" },
  });
  expect((await service.get("c1", actor)).schedule).toBeNull();
});

test("a thread de uma tarefa agendada em pe recusa qualquer troca de situacao (409); a comum aceita", async () => {
  const blocked = serviceOf(scheduled);
  for (const situation of ["awaiting_review", "reserved", "finished"] as const) {
    await expect(blocked.service.setSituation("a1", { situation }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(blocked.service.writeSituation("u1", "a1", situation)).rejects.toMatchObject({ status: 409 });
  }
  expect(blocked.writes).toEqual([]);

  // A de uma vez que ja acabou (sem agendamento) e a rotina cancelada sao threads comuns.
  const settled = serviceOf({ ...scheduled, situation: "finished", schedule: null });
  await settled.service.setSituation("a1", { situation: "awaiting_review" }, actor);
  expect(settled.writes).toEqual(["awaiting_review"]);
});
