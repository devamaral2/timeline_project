import { AgentWorker, type ResolvedModel } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, systemSeenBy, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace, Artifact } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteRecurrenceRepository,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteTranscriptionRequestPlanner,
  SqliteWorkoutCatalog,
} from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createChatTurnHandler } from "../chat-turn";
import { createTranscriptionRunsPort } from "../../reported-runs/transcription/transcription-runs-port";
import { createQueryDestination } from "../destinations/query";
import { createWriteDestination } from "../destinations/write";
import { writeFileSync } from "node:fs";
import { completeStructured, resolveBuiltinModel } from "@repo/agents";
import { z } from "zod";
import { type BonsaiCompletion, decideRoute, localDay, localInstant, resolveDay, SensitiveDataError } from "@repo/routing";
import { sanitize } from "@repo/sanitizer";
import { createFreeModel } from "../../free-model/free-model";
import { createResolveDestination } from "../route";
import { namedDestination } from "../test-host";
import { createBonsaiCompletion } from "./bonsai-client";
import { DB_CASES, ROUTER_CASES, type RouterExpected } from "./eval-cases";

/**
 * A AVALIACAO do Bonsai de verdade (ADR 0056), fora da suite comum: so roda com `BONSAI_EVAL_URL` (um servidor de
 * `apps/bonsai` no ar) e `FREE_MODEL_API_KEY` (a roteadora, o modelo barato na nuvem; `FREE_MODEL` troca o modelo). Mede, em
 * casos SINTETICOS em portugues (`eval-cases.ts`): a roteadora (dado sensivel, destino e ferramentas) e as operacoes do banco
 * de ponta a ponta (roteadora + caminho rapido + `app.db` de verdade), com o tempo de
 * cada uma. Com `BONSAI_EVAL_OUT`, grava o resultado em JSON nesse caminho.
 */
const URL_ = process.env.BONSAI_EVAL_URL;
/**
 * Para comparar, o mesmo servico com um modelo do catalogo do pi no lugar do Bonsai: `BONSAI_EVAL_MODEL=anthropic/claude-haiku-5-5`
 * (com `ANTHROPIC_API_KEY`) ou `openrouter/anthropic/claude-haiku-5.5` (com `OPENROUTER_API_KEY`). Mesmos textos de sistema,
 * mesmos casos e mesmos parsers; a resposta vem por ferramenta com schema (`completeStructured`), nao por gramatica.
 */
const MODEL_ = process.env.BONSAI_EVAL_MODEL;

function catalogPort(selection: string): BonsaiCompletion {
  const [provider, ...rest] = selection.split("/");
  const resolved = resolveBuiltinModel({ provider: provider ?? "", model: rest.join("/") });
  return async (request) => {
    const model = await resolved;
    const schema = request.choices
      ? z.object({ label: z.enum(request.choices as [string, ...string[]]) })
      : z.object({ line: z.string().describe("A linha do comando, exatamente no formato dos comandos acima.") });
    const result = await completeStructured({
      model,
      system: request.system,
      messages: [{ role: "user", content: request.user }],
      schema,
      effort: "low",
      ...(request.signal ? { signal: request.signal } : {}),
      timeoutMs: 60_000,
    });
    const value = result.value as { label?: string; line?: string };
    return { text: value.label ?? value.line ?? "", model: result.model };
  };
}

const real: BonsaiCompletion = MODEL_ ? catalogPort(MODEL_) : createBonsaiCompletion({ url: () => URL_ });
const router = createFreeModel({ apiKey: process.env.FREE_MODEL_API_KEY, model: process.env.FREE_MODEL });
const results: Record<string, unknown> = {};
let app: SqliteTestContext;
let workspace: AgentWorkspace;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let faux: Awaited<ReturnType<typeof createFauxModel>>;
const workers: AgentWorker[] = [];

const USER = "user-a";
const PROJECT = "PA00000000000000000000001";

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
afterAll(() => {
  if (process.env.BONSAI_EVAL_OUT) writeFileSync(process.env.BONSAI_EVAL_OUT, JSON.stringify(results, null, 1));
});
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  app.database.handle.exec(`INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('${PROJECT}', '${USER}', 'diario', 1, 'wave');`);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { cancelPollMs: 20 });
  const artifacts = new SqliteArtifactRepository(app.db);
  const taskCards = new SqliteTaskCardQuery(app.db);
  const recurrences = new SqliteRecurrenceRepository(app.db);
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts,
    taskCards,
    projects: new SqliteProjectQuery(app.db),
    recurrences,
    workouts: new SqliteWorkoutCatalog(app.db),
    transcriptions: new SqliteTranscriptionRequestPlanner({ runs: createTranscriptionRunsPort(store), taskCards, artifacts, recurrences }),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
  faux = await createFauxModel();
});
afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.shutdown();
  temp.cleanup();
});

async function startWorker() {
  const resolveModel = async (): Promise<ResolvedModel> => ({ model: faux.model, streamFn: faux.streamFn });
  const handler = createChatTurnHandler({
    workspace,
    appDatabase: app.database,
    agent: { provider: "faux", model: "faux", resolveModel },
    destinations: [createWriteDestination({ bonsai: real }), createQueryDestination({ bonsai: real }), namedDestination("agent"), namedDestination("config")],
    resolveDestination: createResolveDestination({ complete: router }),
  });
  const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
  workers.push(worker);
  await worker.tick();
  return worker;
}

async function runTurn(text: string) {
  const { run } = await store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
  const worker = await startWorker();
  await worker.idle();
  const done = await store.runs.get(run.id);
  if (!done) throw new Error("run sumiu");
  return done;
}


const updates = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type).map((entry) => entry.payload);

const toolsOf: Record<string, RouterExpected> = { conversa: "nenhuma", internet: "internet", codigo: "codigo", "internet+codigo": "ambos" };
/** O papel que cada resposta da: a escolha "falta ferramenta" quando o papel escolhido nao tem o que o pedido precisa. */
const RANK: Record<string, number> = { nenhuma: 0, internet: 1, codigo: 2, ambos: 2 };
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

describe.skipIf((!URL_ && !MODEL_) || !process.env.FREE_MODEL_API_KEY)("avaliacao do Bonsai de verdade (ou do modelo de BONSAI_EVAL_MODEL)", () => {
  test("a roteadora: dado sensivel, destino e ferramentas", async () => {
        const rows: { text: string; set: string; expected: string; got: string; ms: number; detector?: string }[] = [];
    for (const item of ROUTER_CASES) {
      const started = Date.now();
      let got: string;
      let detector: string | undefined;
      try {
        // Como no handler: o sanitizador vem antes, e o que ele recusa nem chega a roteadora.
        if (!sanitize(item.text).ok) {
          rows.push({ text: item.text, set: item.set, expected: item.expected, got: "SENSIVEL", ms: Date.now() - started, detector: "sanitizador" });
          continue;
        }
        const decision = await decideRoute({ message: item.text }, { complete: router, clock: Date.now });
        got = decision.destination === "query" ? "consulta" : decision.destination === "write" ? "registro" : decision.destination === "config" ? "config" : (toolsOf[decision.label ?? ""] ?? `fallback:${decision.reason}`);
      } catch (error) {
        if (!(error instanceof SensitiveDataError)) throw error;
        got = "SENSIVEL";
        detector = "roteadora";
      }
      rows.push({ text: item.text, set: item.set, expected: item.expected, got, ms: Date.now() - started, ...(detector ? { detector } : {}) });
    }
    const summary = (subset: typeof rows) => {
      const sens = subset.filter((row) => row.expected === "SENSIVEL");
      const clean = subset.filter((row) => row.expected !== "SENSIVEL");
      const db = clean.filter((row) => ["consulta", "registro", "config"].includes(row.expected));
      const tools = clean.filter((row) => row.expected in RANK);
      return {
        total: `${subset.filter((row) => row.got === row.expected).length}/${subset.length}`,
        sensivel_pegos: `${sens.filter((row) => row.got === "SENSIVEL").length}/${sens.length}`,
        sensivel_por_padrao: sens.filter((row) => row.detector === "sanitizador").length,
        alarme_falso: `${clean.filter((row) => row.got === "SENSIVEL").length}/${clean.length}`,
        banco_e_config: `${db.filter((row) => row.got === row.expected).length}/${db.length}`,
        ferramentas_exatas: `${tools.filter((row) => row.got === row.expected).length}/${tools.length}`,
        ferramenta_faltando: tools.filter((row) => !(row.got in RANK) || RANK[row.got]! < RANK[row.expected]!).map((row) => `${row.text} -> ${row.got}`),
        ms_mediana: median(subset.map((row) => row.ms)),
        ms_max: Math.max(...subset.map((row) => row.ms)),
      };
    };
    results.roteadora = {
      ajuste: summary(rows.filter((row) => row.set === "ajuste")),
      novos: summary(rows.filter((row) => row.set === "novos")),
      erros: rows.filter((row) => row.got !== row.expected).map((row) => `[${row.set}] ${row.text} -> ${row.got} (esperado ${row.expected})`),
    };
    console.log(JSON.stringify(results.roteadora, null, 1));
  }, 3_600_000);

  test("o banco de ponta a ponta: consulta, criacao e edicao", async () => {
    const out: Record<string, unknown>[] = [];
    for (const item of DB_CASES) {
      await app.reset();
      const now = new Date();
      const today = localDay(now);
      const at = (day: string, hhmm: string) => localInstant(day, hhmm);
      const yesterday = resolveDay("hoje", new Date(now.getTime() - 86_400_000));
      const insertProject = app.database.handle.prepare("INSERT INTO projects (id, user_id, name, personal, glyph) VALUES (?, ?, ?, ?, 'wave')");
      insertProject.run(PROJECT, USER, "diario", 1);
      for (const [id, name] of [["PC", "Casa"], ["PF", "Faculdade"], ["PB", "Banda"]]) insertProject.run(`${id}0000000000000000000000`, USER, name, 0);
      const insertTask = app.database.handle.prepare("INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at, estimated_finish_at) VALUES (?, ?, ?, 'common', ?, ?, ?, ?)");
      insertTask.run("T1000000000000000000000001", PROJECT, USER, null, "Reunião com a Ana", at(today, "15:00"), at(today, "16:00"));
      insertTask.run("T1000000000000000000000002", PROJECT, USER, "todo", "Pagar o aluguel", null, null);
      insertTask.run("T1000000000000000000000003", PROJECT, USER, null, "Treino", at(today, "18:00"), at(today, "19:00"));
      insertTask.run("T1000000000000000000000004", PROJECT, USER, null, "Jantar com a Bia", at(today, "20:00"), at(today, "21:00"));
      insertTask.run("T1000000000000000000000005", PROJECT, USER, "todo", "Ensaio", null, null);
      insertTask.run("T1000000000000000000000006", PROJECT, USER, "todo", "Lista de compras", null, null);
      insertTask.run("T1000000000000000000000007", "PC0000000000000000000000", USER, "todo", "Comprar tinta", null, null);
      insertTask.run("T1000000000000000000000008", "PC0000000000000000000000", USER, "todo", "Consertar a torneira", at(yesterday, "10:00"), at(yesterday, "11:00"));
      app.database.handle
        .prepare("INSERT INTO artifacts (id, user_id, project_id, type, name, data) VALUES (?, ?, ?, 'text', ?, ?)")
        .run("A1000000000000000000000001", USER, "PF0000000000000000000000", "Resumo de cálculo", JSON.stringify({ body: "limites e derivadas" }));
      faux.faux.setResponses(
        item.path === "modelo"
          ? [
              faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { notes: [{ name: "FALLBACK", content: "x" }] } as never, { id: "f1" })], { stopReason: "toolUse" }),
              faux.ai.fauxAssistantMessage("modelo de antes"),
            ]
          : [],
      );

      const started = Date.now();
      const run = await runTurn(item.text);
      const ms = Date.now() - started;
      const text = String((run.result as { text?: string } | null)?.text ?? run.error ?? "");
      const decision = (await updates(run.id, "routing.decision"))[0] as { destination?: string; label?: string } | undefined;
      const rows = async (sqlText: string) => (await app.query<Record<string, unknown>>(sqlText)).rows;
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
          return hhmmOf(found?.started_at) === "21:00" && dayOf(found?.started_at) === today;
        },
        "Move a tarefa do ensaio para o projeto Banda.": async () => (await task("Ensaio"))?.project === "Banda",
        "Acrescenta ovos na lista de compras.": async () => text === "modelo de antes",
      };
      const steps = await updates(run.id, "step.finished");
      const fast = item.path === "rapido" ? !text.includes("modelo de antes") : undefined;
      const ok = run.status === "succeeded" && (await checks[item.text]!());
      out.push({ text: item.text, kind: item.kind, ok, ms, status: run.status, label: decision?.label, destination: decision?.destination, fast, answer: text, steps: steps.length });
      console.log(ok ? "ok" : "XX", ms, "ms |", item.text, "|", decision?.label, "|", text.replace(/\n/g, " / "));
    }
    const by = (kind: string) => out.filter((row) => row.kind === kind);
    results.banco = {
      resumo: Object.fromEntries(
        ["consulta", "criacao", "edicao"].map((kind) => [kind, { acertos: `${by(kind).filter((row) => row.ok).length}/${by(kind).length}`, ms_mediana: median(by(kind).map((row) => row.ms as number)), ms_max: Math.max(...by(kind).map((row) => row.ms as number)) }]),
      ),
      casos: out,
    };
  }, 3_600_000);
});
