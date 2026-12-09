import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { InMemoryMailbox } from "../api-core/email/testing/in-memory-mailbox";
import { callTool, ScriptedPiProvider, say } from "../infrastructure/pi/testing/scripted-pi-provider";
import { newUser, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * O perfil `email` (spec #321, ticket #330, ADR 0038) pela API em HTTP: a tarefa agendada "E-mail do dia" roda o perfil
 * sobre uma caixa falsa (`InMemoryMailbox`), o modelo e o provedor roteirizado dentro do pi, e a fila e o SQLite sao de
 * verdade. Os e-mails de fixture tem datas relativas a agora: a janela de 24 h e a ordem por data sao do servidor.
 */

const OWNER = "email-owner";
const provider = new ScriptedPiProvider();
const mailbox = new InMemoryMailbox();
let api: ScheduledApi;

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

/** O resumo no formato de fichas (docs/summary-cards.md), com os links do Gmail que a ficha pede. */
const SUMMARY = [
  "Resumo de e-mails — hoje (2 novos, 1 relevante). Um dia calmo.",
  "",
  "## Pedem resposta",
  "",
  "### Boleto do aluguel",
  "De: Imobiliária · 07:10",
  "Vence amanhã, R$ 1.800.",
  "",
  "[Abrir no Gmail](https://mail.google.com/mail/u/0/#inbox/novo)",
  "",
  "## Sem ação",
  "",
  "- **Newsletters:** 1 e-mail ignorado.",
].join("\n");

beforeAll(async () => {
  api = await startScheduledApi({ agentOwner: OWNER, pi: { configureRuntime: provider.configureRuntime, mailbox } });
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(async () => {
  await api.drain();
  await api.reset();
  api.ai.jevCalls = 0;
  provider.script();
  mailbox.reset();
  // Fora de ordem de proposito: o Gmail nao devolve por data. O mais novo e o do meio; o de 3 dias fica fora da janela.
  mailbox.add({ id: "antigo", date: hoursAgo(72), subject: "Fatura velha", snippet: "velha", body: "Fatura de três dias atrás." });
  mailbox.add({ id: "velho", date: hoursAgo(20), from: "Imobiliária <boleto@imob.example>", subject: "Boleto do aluguel", snippet: "Boleto...", body: "Boleto de R$ 1.800 vence amanhã." });
  mailbox.add({ id: "novo", date: hoursAgo(2), from: "Banco <aviso@banco.example>", subject: "Compra aprovada", snippet: "Compra...", body: "Compra de R$ 42,00 aprovada." });
});

const taskName = "Ler e-mails do dia";
const countOf = async (table: string, where: string) =>
  Number((await api.query<{ total: number }>(`SELECT count(*) AS total FROM ${table} WHERE ${where}`)).rows[0]?.total);

/** Cria e roda a tarefa agendada "E-mail do dia", com o roteiro dado, e devolve o pedido terminado. */
async function runDaily(userId: string, taskId: string, ...replies: Parameters<ScriptedPiProvider["script"]>) {
  provider.script(...replies);
  const runId = await api.started(userId, taskId);
  await api.drain();
  return api.request(userId, runId);
}

const seen = () => provider.requests.at(-1)?.messages.join("\n") ?? "";

describe("a execução agendada do perfil email", () => {
  test("lê a caixa, cria a tarefa do dia e o resumo email_summary ligado a ela", async () => {
    const taskId = await api.created(OWNER, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    const run = await runDaily(
      OWNER, taskId,
      callTool("search_emails", { query: "in:inbox newer_than:2d", newerThanHours: 24 }),
      callTool("get_email", { id: "novo" }),
      callTool("save_email_summary", { markdown: SUMMARY }),
      say("Resumo do dia salvo."),
    );

    expect(run).toMatchObject({ kind: "cron_run", status: "completed", agent: "email", message: "Resumo do dia salvo." });
    expect(await countOf("tasks", `name = '${taskName}' AND actor = 'human' AND status = 'todo' AND priority = 'medium'`)).toBe(1);
    const artifacts = await api.query<{ id: string; name: string; data: string; type: string }>(
      "SELECT id, name, data, type FROM artifacts WHERE type = 'email_summary'");
    expect(artifacts.rows).toHaveLength(1);
    expect(artifacts.rows[0]?.name).toMatch(/^E-mail do dia \d{1,2} de [a-zç]+ de \d{4}$/);
    expect(String(artifacts.rows[0]?.data)).toContain("## Pedem resposta");
    expect(await countOf(
      "task_artifact_relation",
      `artifact_id = '${artifacts.rows[0]?.id}' AND task_id IN (SELECT id FROM tasks WHERE name = '${taskName}')`,
    )).toBe(1);
    const scheduledRun = run.steps.map((step) => step.agent);
    expect(scheduledRun).toEqual(["email"]);
  });

  test("a segunda execução no mesmo dia atualiza o resumo e não duplica a tarefa nem o artefato", async () => {
    const taskId = await api.created(OWNER, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    await runDaily(OWNER, taskId, callTool("save_email_summary", { markdown: SUMMARY }), say("Feito."));
    const second = await runDaily(
      OWNER, taskId, callTool("save_email_summary", { markdown: SUMMARY.replace("Um dia calmo.", "Chegou mais um.") }), say("Atualizei."),
    );

    expect(second).toMatchObject({ status: "completed", message: "Atualizei." });
    expect(await countOf("tasks", `name = '${taskName}'`)).toBe(1);
    const artifacts = await api.query<{ data: string }>("SELECT data FROM artifacts WHERE type = 'email_summary'");
    expect(artifacts.rows).toHaveLength(1);
    expect(String(artifacts.rows[0]?.data)).toContain("Chegou mais um.");
    expect(String(artifacts.rows[0]?.data)).not.toContain("Um dia calmo.");
  });

  test("sem e-mail novo, o resumo não tem títulos e nasce como texto, na mesma tarefa do dia", async () => {
    const taskId = await api.created(OWNER, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    await runDaily(OWNER, taskId, callTool("save_email_summary", { markdown: "Resumo de e-mails — hoje: nenhum e-mail novo." }), say("Nada novo."));

    expect(await countOf("tasks", `name = '${taskName}'`)).toBe(1);
    expect(await countOf("artifacts", "type = 'email_summary'")).toBe(0);
    expect(await countOf("artifacts", "type = 'text' AND name LIKE 'E-mail do dia %'")).toBe(1);
  });

  test("outro usuário recebe forbidden: a caixa nem é consultada e o modelo nem é chamado", async () => {
    const other = newUser();
    const taskId = await api.created(other, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    const run = await runDaily(other, taskId, say("Não devia chegar aqui."));

    expect(run.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["email", "failed", "forbidden"]]);
    expect(provider.requests).toHaveLength(0);
    expect(mailbox.calls).toBe(0);
    expect(await countOf("tasks", `name = '${taskName}'`)).toBe(0);
  });
});

describe("as ferramentas de e-mail", () => {
  test("a busca volta ordenada por data, só com as últimas 24 h, com o link do Gmail de cada e-mail", async () => {
    const taskId = await api.created(OWNER, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    await runDaily(OWNER, taskId, callTool("search_emails", { query: "in:inbox newer_than:2d", newerThanHours: 24 }), say("Vi."));

    const result = seen();
    expect(mailbox.searches).toEqual(["in:inbox newer_than:2d"]);
    expect(result).not.toContain("Fatura velha");
    expect(result.indexOf("Compra aprovada")).toBeGreaterThan(-1);
    expect(result.indexOf("Compra aprovada")).toBeLessThan(result.indexOf("Boleto do aluguel"));
    expect(result).toContain("https://mail.google.com/mail/u/0/#inbox/novo");
    expect(result).toContain("https://mail.google.com/mail/u/0/#inbox/velho");
  });

  test("get_email devolve o corpo, e não o trecho da lista", async () => {
    const taskId = await api.created(OWNER, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    await runDaily(OWNER, taskId, callTool("get_email", { id: "velho" }), say("Li."));

    expect(seen()).toContain("Boleto de R$ 1.800 vence amanhã.");
    expect(mailbox.gets).toEqual(["velho"]);
  });

  test("um anexo nunca chega ao modelo como binário: só o nome, o tipo, o tamanho e a referência", async () => {
    const bytes = new Uint8Array(Array.from({ length: 64 }, (_, index) => (index * 7 + 3) % 256));
    mailbox.addAttachment("novo", { id: "att-1", filename: "sessao.fit", mimeType: "application/octet-stream", data: bytes });
    const taskId = await api.created(OWNER, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    await runDaily(
      OWNER, taskId, callTool("get_email", { id: "novo" }), callTool("download_attachment", { messageId: "novo", attachmentId: "att-1" }), say("Baixei."),
    );

    const result = seen();
    expect(mailbox.downloads).toEqual(["novo:att-1"]);
    expect(result).toContain("sessao.fit");
    expect(result).toContain("novo:att-1");
    expect(result).toContain("64");
    expect(result).not.toContain(Buffer.from(bytes).toString("base64"));
    expect(result).not.toContain(Buffer.from(bytes).toString("latin1"));
  });

  test("sem credenciais a caixa diz isso ao agente, que segue sem ela", async () => {
    mailbox.unavailable = true;
    const taskId = await api.created(OWNER, { agent: "email", name: "E-mail do dia", description: "Resuma os e-mails de hoje." });

    const run = await runDaily(OWNER, taskId, callTool("search_emails", { query: "in:inbox" }), say("A caixa não está ligada."));

    expect(seen()).toContain("A caixa de e-mail não está ligada neste ambiente.");
    expect(run).toMatchObject({ status: "completed", message: "A caixa não está ligada." });
  });
});

describe("o agente geral", () => {
  /** Um pedido de chat que o JEV não reconhece: cai no fallback, o agente `geral`. */
  async function chat(userId: string): Promise<void> {
    api.ai.route = "none";
    provider.script(say("Ok."));
    const started = await api.call("POST", "/api/requests", userId, { userId, text: "resuma meus e-mails de hoje" });
    expect(started.status, JSON.stringify(started.json)).toBeLessThan(300);
    await api.drain();
  }

  test("o do dono tem as ferramentas de e-mail e o de outra pessoa não", async () => {
    await chat(OWNER);
    expect(provider.requests[0]?.tools).toEqual(expect.arrayContaining(["search_emails", "get_email", "download_attachment", "save_email_summary"]));

    await chat(newUser());
    expect(provider.requests[0]?.tools).toEqual(expect.arrayContaining(["apply_changes"]));
    for (const tool of ["search_emails", "get_email", "download_attachment", "save_email_summary"]) {
      expect(provider.requests[0]?.tools).not.toContain(tool);
    }
  });
});
