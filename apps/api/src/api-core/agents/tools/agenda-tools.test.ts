import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { agentFileTools } from "./agent-files.tools";
import { agendaReadTools, type AgendaReaders } from "./agenda-read.tools";
import { agendaWriteTools, scheduledTaskBody, type AgendaWriters } from "./agenda-writes.tools";
import { AgentRunState, type AgentToolContext } from "../agent-tool";

const unused = new Proxy({}, { get: () => () => { throw new Error("nao devia ser chamado"); } });
const readers = unused as AgendaReaders;
const writers = unused as AgendaWriters;
const store = { recordStepEntities: vi.fn(async () => {}) };
const conversation = { setProject: vi.fn(), sendToReview: vi.fn() };
const files = { read: vi.fn(), write: vi.fn() };

const tools = [
  ...agendaReadTools(readers),
  ...agendaWriteTools({ writers, conversation, store }),
  ...agentFileTools(files as never),
];

const context = (over: Partial<AgentToolContext["task"]> = {}): AgentToolContext => ({
  owner: { userId: "user-1" },
  task: { id: "t1", requestId: "r1", stepId: "s1", now: new Date("2026-12-08T12:00:00Z"), ...over },
  toolCallId: "call-1",
  idempotency: { key: "s1:call-1", record: async () => {} },
  state: new AgentRunState(),
  model: { provider: "openrouter", model: "google/gemini-4-neon" },
});

describe("ferramentas do agente geral", () => {
  // `parametersOf` roda a cada turno: um esquema que nao vira JSON Schema falharia todo turno do geral, sem aviso.
  test.each(tools.map((tool) => [tool.name, tool] as const))("%s: o esquema dos argumentos vira JSON Schema de objeto", (_name, tool) => {
    const schema = z.toJSONSchema(tool.input, { target: "draft-7", io: "input" }) as { type?: string; anyOf?: unknown[]; oneOf?: unknown[] };
    expect(schema.type === "object" || Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf)).toBe(true);
  });

  test("os nomes sao unicos e cobrem a leitura ampla, as escritas proprias, a conversa e os arquivos", () => {
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual([
      "create_scheduled_task", "get_artifact", "get_recurrence", "get_task", "list_agenda_tasks", "list_artifacts", "list_projects",
      "list_recurrences", "list_tracked_tasks", "read_agent_file", "save_sleep_night", "save_whatsapp_summary", "save_workout",
      "search_places", "send_conversation_to_review", "set_conversation_project", "write_agent_file",
    ]);
  });

  test("as leituras nao gravam; as escritas dizem que gravam; so os arquivos sao do dono", () => {
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    for (const name of ["get_task", "list_agenda_tasks", "list_projects", "search_places", "read_agent_file"]) expect(byName.get(name)?.writes, name).toBe(false);
    for (const name of ["save_workout", "save_sleep_night", "save_whatsapp_summary", "create_scheduled_task", "write_agent_file"]) expect(byName.get(name)?.writes, name).toBe(true);
    expect(tools.filter((tool) => tool.ownerOnly).map((tool) => tool.name).sort()).toEqual(["read_agent_file", "save_whatsapp_summary", "write_agent_file"]);
  });

  test("uma execucao agendada nao cria tarefas agendadas", async () => {
    const create = tools.find((tool) => tool.name === "create_scheduled_task");
    const result = await create?.execute(
      { name: "x", instruction: "y", mode: "repeat", frequency: "daily", time: "07:00" },
      context({ scheduledRun: true }),
    );
    expect(result).toMatchObject({ failed: true });
    expect(result?.text).toMatch(/não cria tarefas agendadas/);
  });
});

describe("corpo da tarefa agendada", () => {
  const NOW = new Date("2026-12-08T12:00:00Z");
  const base = { name: "Resumo", instruction: "Resuma" };

  test("a repeticao semanal vira a mascara de dias e conta desde o dia de hoje", () => {
    const body = scheduledTaskBody({ ...base, mode: "repeat", frequency: "weekly", weekdays: ["mon", "fri"], time: "07:00" }, NOW);
    expect(body.schedule).toMatchObject({ mode: "repeat", frequency: "weekly", weekdays: 0b0100010, time: "07:00", date: "2026-12-08", interval: 1 });
  });

  test.each([
    [{ mode: "once", time: "07:00" }, "date"],
    [{ mode: "repeat", frequency: "daily" }, "time"],
    [{ mode: "repeat", frequency: "weekly", time: "07:00" }, "weekdays"],
    [{ mode: "repeat", frequency: "monthly", time: "07:00" }, "monthDay"],
    [{ mode: "cron" }, "expression"],
  ] as const)("o que a pessoa nao disse nao e inventado: %j pede %s", (rule, field) => {
    expect(() => scheduledTaskBody({ ...base, ...rule } as never, NOW)).toThrow(new RegExp(`'${field}'`));
  });
});
