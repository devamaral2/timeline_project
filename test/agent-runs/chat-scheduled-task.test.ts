import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * O chat cria a tarefa agendada (S26, ADR 0036) na costura API + worker: o turno de conversa (agente geral) chama
 * `create_scheduled_task`, a tarefa nasce no `agents.db` e a API a lista. Nenhuma tarefa nasce no `app.db`.
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;

beforeAll(async () => {
  seam = await startApiWorkerSeam();
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  agents?.database.close();
  await seam?.close();
});

interface ScheduledListed {
  id: string;
  name: string;
  description: string;
  schedule: { mode: string; time: string; frequency: string };
  status: string;
  nextRunAt?: string;
}

test("o assistente cria a tarefa agendada pelo chat: nasce no agents.db aguardando ativacao, a API a lista e o prompt do modelo a menciona", async () => {
  const user = "chat-sched-1";
  const { conversation } = await agents.conversations.create({ userId: user, title: "Ja tem nome" });
  const { run } = await agents.enqueueTurn(conversation.id, { userId: user, turnId: "t1", payload: { text: "fallback: todo dia as 7h resuma meus e-mails", route: "steps" } });
  const { faux, ai, model, streamFn } = await createFauxModel();
  let seen: ReturnType<typeof systemSeenBy> | undefined;
  faux.setResponses([
    (context) => {
      seen = systemSeenBy(context as never);
      return ai.fauxAssistantMessage(
        [ai.fauxToolCall("create_scheduled_task", { name: "Resumo dos e-mails", instruction: "Resuma meus e-mails.", mode: "repeat", frequency: "daily", time: "07:00" }, { id: "call-1" })],
        { stopReason: "toolUse" },
      );
    },
    ai.fauxAssistantMessage("Criei: todo dia as 7h."),
  ]);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never });

  const detail = await seam.finished(user, run.id);

  expect(detail.status).toBe("succeeded");
  expect(seen?.tools).toContain("create_scheduled_task");
  expect(seen?.text).toContain("create_scheduled_task");
  const listed = await seam.call<ScheduledListed[]>(user, "GET", "/api/requests/scheduled");
  expect(listed.status).toBe(200);
  expect(listed.json).toHaveLength(1);
  expect(listed.json[0]).toMatchObject({ name: "Resumo dos e-mails", description: "Resuma meus e-mails.", schedule: { mode: "repeat", time: "07:00", frequency: "daily" } });
  // A que o agente cria aguarda a ativacao da pessoa (ADR 0081): sem proxima execucao ate la.
  expect(listed.json[0]).toMatchObject({ status: "awaiting_activation" });
  expect(listed.json[0]?.nextRunAt).toBeUndefined();
  const [schedule] = await agents.schedules.list(user);
  expect(schedule?.meta.createdFrom).toBe(`${run.id}:call-1`);
  // A tarefa agendada nao e linha do `app.db`.
  expect((await seam.appDb.query("SELECT id FROM tasks")).rows).toEqual([]);
});
