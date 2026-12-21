import type { ResolvedModel } from "@repo/agents";
import { createFauxModel } from "@repo/agents/testing";
import { type ChoiceCompletion, localDay, localInstant, resolveDay, type SchemaCompletion } from "@repo/routing";
import { queryDestination } from "../destinations/query";
import { writeDestination } from "../destinations/write";
import { createResolveDestination } from "../route";
import { namedDestination, type TurnHost } from "../test-host";
import type { DbCase, FakeCommand } from "./eval-cases";
import { fixedModels } from "../../model-choice/testing";

/**
 * SO PARA TESTES: os casos do banco (`DB_CASES`) do pedido ao SQLite, pelo handler do `chat-turn` (roteadora, destino e
 * caminho rapido), com as duas portas do modelo barato injetadas. A suite comum as liga a respostas de mentira
 * (`db-cases.integration.test.ts`) e a avaliacao (`test/model-eval`), ao modelo de verdade.
 */
export const SCENARIO_USER = "user-a";
const DIARY = "PA00000000000000000000001";
const id = (prefix: string) => `${prefix}${"0".repeat(26 - prefix.length)}`;

/** Os projetos, as tarefas e a anotacao que os casos consultam e alteram. */
export async function seedDbScenario(host: TurnHost, now: Date): Promise<void> {
  await host.app.reset();
  const database = host.app.database.handle;
  const insertProject = database.prepare("INSERT INTO projects (id, user_id, name, personal, glyph) VALUES (?, ?, ?, ?, 'wave')");
  insertProject.run(DIARY, SCENARIO_USER, "diario", 1);
  for (const [prefix, name] of [["PC", "Casa"], ["PF", "Faculdade"], ["PB", "Banda"]] as const) insertProject.run(id(prefix), SCENARIO_USER, name, 0);
  const today = localDay(now);
  const yesterday = resolveDay("hoje", new Date(now.getTime() - 86_400_000));
  const insertTask = database.prepare("INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at, estimated_finish_at) VALUES (?, ?, ?, 'common', ?, ?, ?, ?)");
  const at = (day: string, hhmm: string) => localInstant(day, hhmm);
  insertTask.run(id("T1"), DIARY, SCENARIO_USER, null, "Reunião com a Ana", at(today, "15:00"), at(today, "16:00"));
  insertTask.run(id("T2"), DIARY, SCENARIO_USER, "todo", "Pagar o aluguel", null, null);
  insertTask.run(id("T3"), DIARY, SCENARIO_USER, null, "Treino", at(today, "18:00"), at(today, "19:00"));
  insertTask.run(id("T4"), DIARY, SCENARIO_USER, null, "Jantar com a Bia", at(today, "20:00"), at(today, "21:00"));
  insertTask.run(id("T5"), DIARY, SCENARIO_USER, "todo", "Ensaio", null, null);
  insertTask.run(id("T6"), DIARY, SCENARIO_USER, "todo", "Lista de compras", null, null);
  insertTask.run(id("T7"), id("PC"), SCENARIO_USER, "todo", "Comprar tinta", null, null);
  insertTask.run(id("T8"), id("PC"), SCENARIO_USER, "todo", "Consertar a torneira", at(yesterday, "10:00"), at(yesterday, "11:00"));
  database
    .prepare("INSERT INTO artifacts (id, user_id, project_id, type, name, data) VALUES (?, ?, ?, 'text', ?, ?)")
    .run(id("A1"), SCENARIO_USER, id("PF"), "Resumo de cálculo", JSON.stringify({ body: "limites e derivadas" }));
}

/** O que o `app.db` e a resposta tem de mostrar em cada caso, pelo texto dele. */
async function passed(host: TurnHost, item: DbCase, text: string, now: Date): Promise<boolean> {
  const rows = async (sqlText: string) => (await host.app.query<Record<string, unknown>>(sqlText)).rows;
  const task = async (name: string) => (await rows(`SELECT t.name, t.status, t.started_at, p.name AS project FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.name LIKE '%${name}%'`))[0];
  const hhmmOf = (value: unknown) => (typeof value === "string" ? new Date(new Date(value).getTime() - 3 * 3_600_000).toISOString().slice(11, 16) : undefined);
  const dayOf = (value: unknown) => (typeof value === "string" ? localDay(new Date(value)) : undefined);
  const checks: Record<string, () => Promise<boolean>> = {
    "O que eu tenho hoje?": async () => text.includes("Reunião com a Ana") && text.includes("Treino"),
    "Quais tarefas do projeto Casa ainda não terminei?": async () => text.includes("Comprar tinta") && text.includes("Consertar a torneira") && !text.includes("Ensaio"),
    "Tenho alguma tarefa atrasada?": async () => text.includes("Consertar a torneira"),
    "Eu já paguei o aluguel?": async () => text.includes("Pagar o aluguel") && text.includes("em aberto") && (await task("aluguel"))?.status === "todo",
    "Que horas é a reunião com a Ana?": async () => text.includes("Reunião com a Ana") && text.includes("15:00"),
    "Mostra minhas anotações do projeto Faculdade.": async () => text.includes("Resumo de cálculo"),
    "Amanhã tenho dentista às 9h.": async () => {
      const found = await task("entista");
      return dayOf(found?.started_at) === resolveDay("amanha", now) && hhmmOf(found?.started_at) === "09:00";
    },
    "Cria uma tarefa de comprar ração para o gato no projeto Casa.": async () => {
      const found = await task("ração");
      return found?.status === "todo" && found?.project === "Casa";
    },
    "Anota: ideia de app para dividir contas.": async () => (await rows("SELECT data FROM artifacts WHERE type = 'text' AND data LIKE '%dividir contas%'")).length === 1,
    "Corrida toda segunda às 7h.": async () => {
      const [series] = await rows("SELECT freq, byweekday, time_of_day FROM recurrences");
      return series?.freq === "weekly" && series?.byweekday === 2 && String(series?.time_of_day).startsWith("07:00");
    },
    "Já paguei o aluguel.": async () => (await task("aluguel"))?.status === "done",
    "Cancela o treino de hoje.": async () => (await task("Treino"))?.status === "cancel",
    "Muda o jantar com a Bia para as 21h.": async () => {
      const found = await task("Jantar");
      return hhmmOf(found?.started_at) === "21:00" && dayOf(found?.started_at) === localDay(now);
    },
    "Move a tarefa do ensaio para o projeto Banda.": async () => (await task("Ensaio"))?.project === "Banda",
    "Acrescenta ovos na lista de compras.": async () => text === AGENT_ANSWER,
  };
  const check = checks[item.text];
  if (!check) throw new Error(`caso sem conferencia: ${item.text}`);
  return check();
}

/** A resposta do agente de antes, que assume os casos `modelo`. */
const AGENT_ANSWER = "modelo de antes";

export interface DbCaseResult {
  id: string;
  text: string;
  kind: DbCase["kind"];
  ok: boolean;
  ms: number;
  status: string;
  /** Se o caminho rapido resolveu (nos casos `rapido`). */
  fast?: boolean;
  answer: string;
}

/** Semeia o `app.db`, roda o caso e confere. Cada caso parte de bancos novos. */
export async function runDbCase(host: TurnHost, item: DbCase, ports: { complete: ChoiceCompletion; freeSchema: SchemaCompletion }): Promise<DbCaseResult> {
  await host.reset();
  const now = new Date();
  await seedDbScenario(host, now);
  const faux = await createFauxModel();
  faux.faux.setResponses(
    item.path === "modelo"
      ? [
          faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { notes: [{ name: "FALLBACK", content: "x" }] } as never, { id: "f1" })], { stopReason: "toolUse" }),
          faux.ai.fauxAssistantMessage(AGENT_ANSWER),
        ]
      : [],
  );
  const resolveModel = async (): Promise<ResolvedModel> => ({ model: faux.model, streamFn: faux.streamFn });
  const { run: queued } = await host.store.enqueueRun({ userId: SCENARIO_USER, kind: "chat-turn", payload: { text: item.text, route: "steps" } });
  const started = Date.now();
  const run = await host.runTurn(queued.id, {
    models: fixedModels({ provider: "faux", model: "faux", resolveModel }),
    destinations: [writeDestination, queryDestination, namedDestination("agent"), namedDestination("config")],
    resolveDestination: createResolveDestination({ complete: ports.complete }),
    freeSchema: ports.freeSchema,
  });
  const ms = Date.now() - started;
  const answer = String((run.result as { text?: string } | null)?.text ?? run.error ?? "");
  return {
    id: item.id,
    text: item.text,
    kind: item.kind,
    ok: run.status === "succeeded" && (await passed(host, item, answer, now)),
    ms,
    status: run.status,
    ...(item.path === "rapido" ? { fast: answer !== AGENT_ANSWER } : {}),
    answer,
  };
}

/** A resposta de chat completions com o comando de mentira do caso: os campos que ele nao diz vao `null`. */
export function commandResponse(request: { response_format: { json_schema: { schema: { required: string[] } } }; messages: { content: string }[] }, reply: FakeCommand): Response {
  const user = request.messages[1]?.content ?? "";
  const { task, ...fields } = reply;
  const number = task === undefined ? undefined : new RegExp(`^#(\\d+) ${task} \\(`, "m").exec(user)?.[1];
  if (task !== undefined && number === undefined) throw new Error(`a tarefa "${task}" nao esta na lista do pedido`);
  const empty = Object.fromEntries(request.response_format.json_schema.schema.required.map((key) => [key, null]));
  const content = JSON.stringify({ ...empty, ...fields, ...(number === undefined ? {} : { tarefa: Number(number) }) });
  return new Response(JSON.stringify({ model: "modelo/de-mentira", choices: [{ message: { role: "assistant", content } }] }));
}
