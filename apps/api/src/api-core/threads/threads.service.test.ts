import { expect, test } from "vitest";
import type { AgentRunRecord } from "../agent-runs/agent-runtime-client";
import type { ThreadRecord, ThreadStore } from "./thread-store";
import { ThreadsService } from "./threads.service";

const actor = { userId: "u1" };
const at = new Date("2026-12-13T12:00:00Z");

const waitingRun = {
  id: "r1", userId: "u1", kind: "chat-turn", status: "awaiting_user", prompt: "oi", projectId: "p1", result: null, error: null,
  createdAt: at, startedAt: at, finishedAt: null, phase: null, conversationId: "c1", threadId: "c1", meta: {},
} satisfies AgentRunRecord;

const thread: ThreadRecord = {
  id: "c1", userId: "u1", kind: "chat", title: "Conversa", projectId: "p1", situation: "awaiting_review",
  lastRun: { id: "r1", kind: "chat-turn", status: "awaiting_user", phase: null, createdAt: at, finishedAt: null },
  runCount: 1, createdAt: at, lastActivityAt: at,
};

const store = {
  list: async () => ({ items: [thread], nextCursor: null }),
  get: async () => thread,
  runs: async () => [waitingRun],
} as unknown as ThreadStore;

const service = new ThreadsService(store, async () => "p-default");

test("as rotas da thread devolvem Aguardando resposta como e, sem mexer na situacao da pessoa", async () => {
  const page = await service.list({}, actor);
  expect(page.items[0]).toMatchObject({ status: "awaiting_user", situation: "awaiting_review", lastRun: { status: "awaiting_user", finishedAt: null } });

  const detail = await service.get("c1", actor);
  expect(detail).toMatchObject({ status: "awaiting_user", situation: "awaiting_review" });
  expect(detail.runs.map((run) => run.status)).toEqual(["awaiting_user"]);
});
