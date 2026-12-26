import { TRANSCRIPTION_RUN_KIND } from "@repo/agents/store";
import { FREE_LIMIT_REACHED_CODE } from "@repo/contracts";
import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsStoreScheduledTasks } from "../../infrastructure/agents/agents-store-scheduled-tasks";
import { AgentsStoreTranscriptionRuns, createTranscriptionRunsPort } from "../transcription/agents-store-transcription-runs";
import { KNOWN_FILE, StandaloneCreationKit } from "./testing/standalone-creation-kit";

/**
 * O que conta como um pedido alem da mensagem (spec #436, ADR 0068), por quem a API cria: voz, edicoes, transcricao e
 * "Executar agora". Cada um conta um, a falha nossa devolve e, sem vaga, `403` `free_limit_reached` e nada e criado.
 */
const MODEL = "~deepseek/deepseek-flash-latest";
const actor = { userId: "ana", email: "ana@example.com", } as never;
/** Quem administra (#461) edita skills e agentes e, como em todo pedido, nao gasta o pedido gratis (#488). */
const admin = { userId: "ana", email: "ana@example.com", admin: true } as never;
const VIDEO = { url: "https://www.youtube.com/watch?v=abc123def45", videoId: "abc123def45", day: "2026-12-21" };
const refused = { status: 403, details: { code: FREE_LIMIT_REACHED_CODE, used: 1, limit: 1 } };

let kit: StandaloneCreationKit;

beforeEach(() => {
  kit = new StandaloneCreationKit({ free: { model: MODEL, limit: 1 } });
  kit.tasks.set("t1", { id: "t1", userId: "ana", projectId: null });
  kit.artifacts.set("s1", { id: "s1", userId: "ana", type: "skill", data: { path: KNOWN_FILE } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  kit.close();
});

const runs = async () => (await kit.store.database.all<{ kind: string }>(sql`SELECT kind FROM agent_runs ORDER BY rowid`)).map((row) => row.kind);
const spendTheSlot = () => kit.store.enqueueRun({ userId: "ana", kind: "chat-turn", usage: { credential: "free", provider: "openrouter", model: MODEL, limit: 1 } });

const requests: [string, string, () => Promise<unknown>][] = [
  ["a frase de voz", "voice", () => kit.starts.startVoice({ transcript: "correr amanha", clientMessageId: "v1" }, actor)],
  ["a edicao de um item", "entity-edit", () => kit.starts.startEdit({ userId: "ana", text: "mude", entityType: "task", entityId: "t1" }, actor)],
];

// Skills e agentes so se editam com o papel `admin`, e quem administra nao conta pedido gratis.
const adminOnly: [string, () => Promise<unknown>][] = [
  ["a edicao de uma skill pela tela", () => kit.starts.startEdit({ userId: "ana", text: "mude", entityType: "skill_artifact", entityId: "s1" }, admin)],
  ["o pedido de alteracao de um arquivo", () => kit.starts.startAgentFileEdit({ path: KNOWN_FILE, request: "mude", clientMessageId: "f1" }, admin)],
];

describe.each(adminOnly)("%s", (_name, request) => {
  it("abre a agent-file-edit sem gastar o pedido gratis, mesmo no limite", async () => {
    await spendTheSlot();

    await request();

    expect(await runs()).toEqual(["chat-turn", "agent-file-edit"]);
    expect(await kit.store.usage.freeUsed("ana")).toBe(1);
  });
});

describe.each(requests)("%s", (_name, kind, request) => {
  it("conta um, e o cancelamento antes do modelo devolve", async () => {
    await request();

    const [run] = await kit.store.runs.list("ana", {});
    expect(await kit.store.usage.get(run?.id ?? "")).toMatchObject({ kind, credential: "free", model: MODEL });
    expect(await kit.store.usage.freeUsed("ana")).toBe(1);
    await kit.store.jobs.requestCancel(run?.id ?? "", "ana");
    expect(await kit.store.usage.freeUsed("ana")).toBe(0);
  });

  it("sem vaga, 403 e nada e criado", async () => {
    await spendTheSlot();

    await expect(request()).rejects.toMatchObject(refused);

    expect(await runs()).toEqual(["chat-turn"]);
  });
});

it("reenviar a mesma frase no limite devolve o mesmo pedido, sem gastar", async () => {
  const say = () => kit.starts.startVoice({ transcript: "correr", clientMessageId: "v1" }, actor);

  const first = await say();

  expect(await say()).toBe(first);
  expect(await kit.store.usage.freeUsed("ana")).toBe(1);
});

describe("a transcricao pedida pela API", () => {
  it("conta um; o mesmo video que ainda espera nao conta outro", async () => {
    const transcriptions = new AgentsStoreTranscriptionRuns(kit.store, kit.reserve);

    const first = await transcriptions.open("ana", VIDEO);
    const again = await transcriptions.open("ana", VIDEO);

    expect(again.requestId).toBe(first.requestId);
    expect(await kit.store.usage.get(first.requestId)).toMatchObject({ kind: TRANSCRIPTION_RUN_KIND, credential: "free" });
    expect(await kit.store.usage.freeUsed("ana")).toBe(1);
    await transcriptions.cancel("ana", first.requestId);
    expect(await kit.store.usage.freeUsed("ana")).toBe(0);
  });

  it("sem vaga, 403 e nada e criado", async () => {
    await spendTheSlot();

    await expect(new AgentsStoreTranscriptionRuns(kit.store, kit.reserve).open("ana", VIDEO)).rejects.toMatchObject(refused);
    await expect(createTranscriptionRunsPort(kit.store, kit.reserve).open("ana", VIDEO)).rejects.toMatchObject(refused);

    expect(await runs()).toEqual(["chat-turn"]);
  });

  it("pedida por um agente numa mensagem que e so o link, conta como a transcricao e nao como mensagem", async () => {
    const { run: message } = await kit.store.enqueueRun({
      userId: "ana", kind: "chat-turn", payload: { text: VIDEO.url, route: "steps" }, usage: { credential: "free", provider: "openrouter", model: MODEL, limit: 1 },
    });

    await createTranscriptionRunsPort(kit.store, kit.reserve).open("ana", { ...VIDEO, originRunId: message.id });

    expect(await kit.store.usage.freeUsed("ana")).toBe(1);
  });
});

describe("o \"Executar agora\"", () => {
  const create = async () => {
    const tasks = new AgentsStoreScheduledTasks(kit.store, kit.reserve);
    const schedule = await kit.store.schedules.create({
      userId: "ana", agent: { name: "resumo", config: { instruction: "resuma" } }, projectId: "p1",
      schedule: { mode: "repeat", every: 1, unit: "hour", timezone: "America/Sao_Paulo" }, nextRunAt: null,
    });
    return { tasks, id: schedule.agentId };
  };

  it("conta um", async () => {
    const { tasks, id } = await create();

    const started = await tasks.startRun("ana", id, 10);

    expect(started.outcome).toBe("started");
    expect(await kit.store.usage.freeUsed("ana")).toBe(1);
  });

  it("sem vaga, 403 e nada e criado", async () => {
    const { tasks, id } = await create();
    await spendTheSlot();

    await expect(tasks.startRun("ana", id, 10)).rejects.toMatchObject(refused);

    expect(await runs()).toEqual(["chat-turn"]);
  });
});
