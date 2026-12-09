import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { loadAgentProfile } from "../api-core/agents/agent-profile";
import { incoming, InMemoryWhatsAppStore } from "../api-core/whatsapp/testing/whatsapp-test-kit";
import { callTool, ScriptedPiProvider, say } from "../infrastructure/pi/testing/scripted-pi-provider";
import { newUser, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * O perfil `whatsapp` (spec #321, ticket #333, ADR 0038) pela API em HTTP: a tarefa agendada "WhatsApp do dia" roda o
 * perfil sobre a porta de leitura falsa (`InMemoryWhatsAppStore`), o modelo e o provedor roteirizado dentro do pi, e a fila
 * e o SQLite sao de verdade. As mensagens de fixture tem horas relativas a agora: a janela do dia e do servidor.
 */

const OWNER = "whatsapp-owner";
const provider = new ScriptedPiProvider();
const store = new InMemoryWhatsAppStore();
let api: ScheduledApi;

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

/** O resumo no formato de fichas (docs/summary-cards.md), com o link da conversa que a ficha pede. */
const SUMMARY = {
  title: "Conversas de hoje",
  markdown: [
    "Uma conversa pede resposta ainda hoje.",
    "",
    "## Pedem resposta",
    "",
    "### Ana",
    "De: Ana · 09:12",
    "Pergunta quem leva o almoço de domingo.",
    "Prazo: hoje, 12h",
    "",
    "[Abrir no WhatsApp](https://wa.me/5511999990000)",
    "",
    "## Para saber",
    "",
    "- **Condomínio:** a água fecha na quinta.",
  ].join("\n"),
};

beforeAll(async () => {
  api = await startScheduledApi({ agentOwner: OWNER, pi: { configureRuntime: provider.configureRuntime, whatsAppReader: store } });
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(async () => {
  await api.drain();
  await api.reset();
  api.ai.jevCalls = 0;
  provider.script();
  store.reset();
  await store.saveMessages([
    incoming({ id: "a1", at: hoursAgo(30), text: "mensagem de ontem" }),
    incoming({ id: "a2", at: hoursAgo(3), text: "quem leva o almoço de domingo?" }),
    incoming({
      id: "g1", at: hoursAgo(1), chatId: "120363000000000000@g.us", senderId: "5511988880000@s.whatsapp.net",
      senderName: "Bia", text: "reunião do condomínio na quinta",
    }),
  ]);
});

const countOf = async (table: string, where: string) =>
  Number((await api.query<{ total: number }>(`SELECT count(*) AS total FROM ${table} WHERE ${where}`)).rows[0]?.total);

/** Cria e roda a tarefa agendada "WhatsApp do dia", com o roteiro dado, e devolve o pedido terminado. */
async function runDaily(userId: string, taskId: string, ...replies: Parameters<ScriptedPiProvider["script"]>) {
  provider.script(...replies);
  const runId = await api.started(userId, taskId);
  await api.drain();
  return api.request(userId, runId);
}

const seen = () => provider.requests.at(-1)?.messages.join("\n") ?? "";
const daily = (userId = OWNER) =>
  api.created(userId, { agent: "whatsapp", name: "WhatsApp do dia", description: "Resuma as conversas importantes de hoje." });

describe("a execução agendada do perfil whatsapp", () => {
  test("lê as conversas e grava o resumo whatsapp_summary na Leitura diária, com o link de cada conversa", async () => {
    const taskId = await daily();

    const run = await runDaily(
      OWNER, taskId,
      callTool("list_whatsapp_chats", { sinceHours: 24 }),
      callTool("read_whatsapp_chat", { chatId: "5511999990000@s.whatsapp.net", sinceHours: 24 }),
      callTool("save_whatsapp_summary", SUMMARY),
      say("Resumo do WhatsApp salvo."),
    );

    expect(run).toMatchObject({ kind: "cron_run", status: "completed", agent: "whatsapp", message: "Resumo do WhatsApp salvo." });
    expect(run.steps.map((step) => step.agent)).toEqual(["whatsapp"]);
    expect(await countOf("tasks", "name = 'Leitura diária' AND status = 'todo'")).toBe(1);
    const artifacts = await api.query<{ id: string; data: string }>("SELECT id, data FROM artifacts WHERE type = 'whatsapp_summary'");
    expect(artifacts.rows).toHaveLength(1);
    expect(String(artifacts.rows[0]?.data)).toContain("[Abrir no WhatsApp](https://wa.me/5511999990000)");
    expect(await countOf(
      "task_artifact_relation",
      `artifact_id = '${artifacts.rows[0]?.id}' AND task_id IN (SELECT id FROM tasks WHERE name = 'Leitura diária')`,
    )).toBe(1);
  });

  test("a segunda execução no mesmo dia atualiza o mesmo resumo", async () => {
    const taskId = await daily();

    await runDaily(OWNER, taskId, callTool("save_whatsapp_summary", SUMMARY), say("Feito."));
    const second = await runDaily(
      OWNER, taskId,
      callTool("save_whatsapp_summary", { ...SUMMARY, markdown: SUMMARY.markdown.replace("pede resposta", "pedem resposta, e chegou mais uma") }),
      say("Atualizei."),
    );

    expect(second).toMatchObject({ status: "completed", message: "Atualizei." });
    expect(await countOf("tasks", "name = 'Leitura diária'")).toBe(1);
    const artifacts = await api.query<{ data: string }>("SELECT data FROM artifacts WHERE type = 'whatsapp_summary'");
    expect(artifacts.rows).toHaveLength(1);
    expect(String(artifacts.rows[0]?.data)).toContain("e chegou mais uma");
  });

  test("outra conta não cria a tarefa agendada do perfil: o servidor recusa e nada roda", async () => {
    const response = await api.call("POST", "/api/requests/scheduled", newUser(), {
      name: "WhatsApp do dia", description: "Resuma as conversas importantes de hoje.", schedule: SCHEDULE, agent: "whatsapp",
    });

    expect(response.status, JSON.stringify(response.json)).toBe(403);
    expect(await countOf("tasks", "kind = 'cron'")).toBe(0);
    expect(provider.requests).toHaveLength(0);
    expect(store.reads).toBe(0);
  });

  test("a edição não passa o perfil do dono para outra conta", async () => {
    const other = newUser();
    const taskId = await api.created(other, { name: "Rotina", description: "Faça algo." });

    const response = await api.call("PUT", `/api/requests/scheduled/${taskId}`, other, {
      name: "Rotina", description: "Faça algo.", schedule: SCHEDULE, agent: "whatsapp",
    });

    expect(response.status, JSON.stringify(response.json)).toBe(403);
    expect((await api.scheduled(other, taskId)).agent).toBeUndefined();
  });

  test("o perfil tem 30 minutos de teto para a execução agendada", async () => {
    expect(loadAgentProfile("whatsapp")).toMatchObject({ users: "owner", scheduledTimeoutMs: 1_800_000 });
  });
});

describe("as ferramentas de WhatsApp", () => {
  test("list_whatsapp_chats devolve as conversas do período, da mais recente, com o link de quem tem número", async () => {
    const taskId = await daily();

    await runDaily(OWNER, taskId, callTool("list_whatsapp_chats", { sinceHours: 24 }), say("Vi."));

    const result = seen();
    expect(store.lists).toBe(1);
    expect(result).toContain("120363000000000000@g.us");
    expect(result).toContain("https://wa.me/5511999990000");
    expect(result.indexOf("120363000000000000@g.us")).toBeLessThan(result.indexOf("5511999990000@s.whatsapp.net"));
    // A conversa direta tem so a mensagem de 3 h na janela de 24 h: a de ontem fica fora da contagem.
    expect(result).toMatch(/messageCount\W+1\b/);
  });

  test("read_whatsapp_chat devolve as mensagens em ordem, com o texto e quem escreveu", async () => {
    const taskId = await daily();

    await runDaily(OWNER, taskId, callTool("read_whatsapp_chat", { chatId: "5511999990000@s.whatsapp.net" }), say("Li."));

    const result = seen();
    expect(result).toContain("quem leva o almoço de domingo?");
    expect(result.indexOf("mensagem de ontem")).toBeLessThan(result.indexOf("quem leva o almoço de domingo?"));
  });

  test("uma conversa que a ponte nunca guardou volta como erro da ferramenta, e o agente segue", async () => {
    const taskId = await daily();

    const run = await runDaily(OWNER, taskId, callTool("read_whatsapp_chat", { chatId: "0@s.whatsapp.net" }), say("Não achei."));

    expect(seen()).toContain("A ponte não guardou nenhuma mensagem dessa conversa no período.");
    expect(run).toMatchObject({ status: "completed", message: "Não achei." });
  });

  test("nenhuma ferramenta envia mensagem: o perfil só tem as de leitura e a do resumo", async () => {
    const taskId = await daily();

    await runDaily(OWNER, taskId, say("Ok."));

    const tools = provider.requests[0]?.tools ?? [];
    expect(tools).toEqual(expect.arrayContaining(["list_whatsapp_chats", "read_whatsapp_chat", "save_whatsapp_summary", "list_agenda_tasks"]));
    expect(tools.filter((tool) => /send|reply|delete/i.test(tool)).sort()).toEqual([]);
  });
});

describe("o agente geral", () => {
  /** Um pedido de chat que o JEV não reconhece: cai no fallback, o agente `geral`. */
  async function chat(userId: string): Promise<void> {
    api.ai.route = "none";
    provider.script(say("Ok."));
    const started = await api.call("POST", "/api/requests", userId, { userId, text: "resuma meu whatsapp de hoje" });
    expect(started.status, JSON.stringify(started.json)).toBeLessThan(300);
    await api.drain();
  }

  test("o do dono tem as ferramentas de WhatsApp e o de outra pessoa não", async () => {
    await chat(OWNER);
    expect(provider.requests[0]?.tools).toEqual(expect.arrayContaining(["list_whatsapp_chats", "read_whatsapp_chat", "save_whatsapp_summary"]));

    await chat(newUser());
    expect(provider.requests[0]?.tools).toEqual(expect.arrayContaining(["apply_changes"]));
    for (const tool of ["list_whatsapp_chats", "read_whatsapp_chat", "save_whatsapp_summary"]) {
      expect(provider.requests[0]?.tools).not.toContain(tool);
    }
  });
});
