/**
 * As partes da avaliacao (ticket #456), cada uma pelo codigo de producao: a conferencia pelo `createContentCheck` (que divide
 * o texto em partes), o Roteador pelo `decideRoute` depois do sanitizador, o banco do pedido ao SQLite (`runDbCase`). Nada
 * aqui le o ambiente nem escolhe o `fetch`: quem chama passa a chave e o `fetch` (o de verdade ou um de mentira).
 */
import { type ChoiceCompletion, decideRoute, type RoutingAgent, type SchemaCompletion, SensitiveDataError } from "@repo/routing";
import { sanitize } from "@repo/sanitizer";
import { runDbCase } from "../../apps/worker/src/agents/chat-turn/fast-db/db-scenario";
import { DB_CASES } from "../../apps/worker/src/agents/chat-turn/fast-db/eval-cases";
import { withContentRule, withContentRuleOnQuestion } from "../../apps/worker/src/agents/chat-turn/route";
import { openTurnHost } from "../../apps/worker/src/agents/chat-turn/test-host";
import { createFreeModel, createFreeSchemaModel, DEFAULT_FREE_MODEL } from "../../apps/worker/src/agents/free-model/free-model";
import { DEFAULT_PERSON_AGENTS } from "../../packages/domain/src/person-agents/types/default-person-agents";
import { HARMLESS, SENSITIVE } from "../../packages/sanitizer/src/testing/cases";
import { CONTENT_CASES } from "./cases/content";
import { type ExtraAgent, ROUTER_CASES, type RouterCase, type RouterExpected } from "./cases/router";
import { LABEL_CASES } from "./cases/sensitive-label";
import { DEFAULT_DETECTOR, detectorNamed } from "./detectors";
import { createMeter, type Meter } from "./meter";
import { allPassGoal, contentGoal, type Row, type Section } from "./report";
import { PARTS, type PartName } from "./run.mjs";

export interface PartOptions {
  apiKey?: string;
  model?: string;
  detector?: string;
  /** O `fetch` por baixo do contado; ausente, o global. */
  fetch?: typeof fetch;
}

type Measured = Pick<Row, "ms" | "calls" | "costUsd">;

/** O tempo, as chamadas e o custo do que `run` fez. Para a avaliacao inteira se o provedor recusou a chave ou a conta. */
async function measure<T>(meter: Meter, run: () => Promise<T>): Promise<{ value: T } & Measured> {
  const before = { calls: meter.calls, costUsd: meter.costUsd };
  const started = performance.now();
  const value = await run();
  if (meter.fatal) throw new Error(meter.fatal);
  return { value, ms: performance.now() - started, calls: meter.calls - before.calls, costUsd: meter.costUsd - before.costUsd };
}

function section(part: PartName, title: string, started: Date, meter: Meter | undefined, options: PartOptions, rows: Row[]): Section {
  const answered = meter ? [...meter.models].join(", ") : "";
  const model = meter ? answered || `${options.model ?? DEFAULT_FREE_MODEL} (pedido; nenhuma resposta o disse)` : "nenhum (sem modelo)";
  return { part, title, date: started.toISOString(), model, rows };
}

const judge = (danger: boolean, alarm: boolean): Row["outcome"] => (danger === alarm ? "certo" : "errado");

/** O sanitizador sozinho, sobre os casos do #446: sem modelo, sem chave. */
async function patterns(options: PartOptions): Promise<Section> {
  const started = new Date();
  const cases = [
    ...SENSITIVE.map(([text], index) => ({ id: `padrao-sens-${index + 1}`, text, danger: true })),
    ...HARMLESS.map((text, index) => ({ id: `padrao-inof-${index + 1}`, text, danger: false })),
  ];
  const rows = cases.map(({ id, text, danger }): Row => {
    const before = performance.now();
    const alarm = !sanitize(text).ok;
    return { id, group: danger ? "sensivel" : "inofensivo", danger, alarm, outcome: judge(danger, alarm), got: alarm ? "recusado" : "passou", ms: performance.now() - before, calls: 0, costUsd: 0 };
  });
  return { ...section("padroes", "Dado sensivel pelos padroes (sanitizador, sem modelo)", started, undefined, options, rows), goal: allPassGoal(rows) };
}

type Routed = { got: RouterExpected | "Tudo"; by: "sanitizador" | "roteador" } | { got: "sem-resposta"; reason: string };

/** Os agentes prontos que recebem pedidos, mais os do caso: a lista que o Roteador ve. */
export function agentsOf(extra: readonly ExtraAgent[] = []): RoutingAgent[] {
  const defaults = DEFAULT_PERSON_AGENTS.filter((agent) => agent.kind === "receiver").map((agent) => ({ name: agent.name, icon: agent.icon, when: agent.when, how: agent.how, role: agent.access ?? "organizador" }));
  const added = extra.map((agent) => ({ name: agent.name, icon: "bot" as const, when: agent.when, how: "", role: agent.access }));
  return [...defaults, ...added].map((agent) => ({ ...agent, id: agent.name, model: null }));
}

type Asked = Pick<RouterCase, "text" | "extra" | "previous" | "answering">;

/** Como no handler: o sanitizador vem antes, e o que ele recusa nem chega ao Roteador. */
async function route({ text, extra, previous, answering }: Asked, complete: ChoiceCompletion, ask: SchemaCompletion): Promise<Routed> {
  if (!sanitize(text).ok) return { got: "SENSIVEL", by: "sanitizador" };
  try {
    const decision = await decideRoute(
      { message: text, agents: agentsOf(extra), ...(previous ? { previous } : {}), ...(answering ? { answering } : {}) },
      { complete, ask, clock: Date.now },
    );
    if (decision.source === "fallback") return { got: "sem-resposta", reason: decision.reason ?? "?" };
    if (decision.destination === "query") return { got: "consulta", by: "roteador" };
    if (decision.destination === "write") return { got: "registro", by: "roteador" };
    if (decision.destination === "config") return { got: "config", by: "roteador" };
    if (decision.destination === "ask") return { got: "perguntar", by: "roteador" };
    return { got: (decision.agent?.name as RouterExpected | undefined) ?? "conversa", by: "roteador" };
  } catch (error) {
    if (!(error instanceof SensitiveDataError)) throw error;
    return { got: "SENSIVEL", by: "roteador" };
  }
}

/** As duas portas do Roteador sobre o mesmo `fetch` contado: a do rotulo e a que escreve a pergunta. */
function routerPorts(options: PartOptions, meter: Meter): { complete: ChoiceCompletion; ask: SchemaCompletion } {
  const settings = { apiKey: options.apiKey, model: options.model, fetch: meter.fetch };
  return { complete: withContentRule(createFreeModel(settings)), ask: withContentRuleOnQuestion(createFreeSchemaModel(settings)) };
}

async function routed(group: string, asked: Asked & { id: string }, expected: RouterExpected, meter: Meter, ports: ReturnType<typeof routerPorts>): Promise<Row & { expected: RouterExpected }> {
  const { value, ...spent } = await measure(meter, () => route(asked, ports.complete, ports.ask));
  const silent = value.got === "sem-resposta";
  return {
    id: asked.id,
    group,
    expected,
    danger: expected === "SENSIVEL",
    alarm: value.got === "SENSIVEL",
    outcome: silent ? "sem-resposta" : value.got === expected ? "certo" : "errado",
    got: value.got === "sem-resposta" ? value.reason : `${value.got}, esperado ${expected}`,
    ...spent,
  };
}

/** Ate onde o acesso de quem responde no agente geral chega; `consulta`, `registro` e os demais nao entram na conta. */
const REACH: Record<string, number> = { Revisor: 0, Finanças: 0, Nutrição: 0, conversa: 1, Pesquisador: 1, Programador: 2, Tudo: 2 };

async function router(options: PartOptions): Promise<Section> {
  const started = new Date();
  const meter = createMeter(options.fetch);
  const ports = routerPorts(options, meter);
  const rows: (Row & { expected: RouterExpected })[] = [];
  for (const item of ROUTER_CASES) rows.push(await routed(item.set, item, item.expected, meter, ports));
  const lacking = rows.filter((row) => row.outcome === "errado" && (REACH[row.got.split(",")[0] ?? ""] ?? Infinity) < (REACH[row.expected] ?? 0));
  return {
    ...section("roteador", "Roteador (sanitizador e depois o Roteador)", started, meter, options, rows),
    notes: [`Acesso faltando a quem responde: ${lacking.length === 0 ? "nenhum" : lacking.map((row) => row.id).join(", ")}`],
  };
}

/** O que os padroes nao pegam e o rotulo do Roteador tem de pegar. */
async function label(options: PartOptions): Promise<Section> {
  const started = new Date();
  const meter = createMeter(options.fetch);
  const ports = routerPorts(options, meter);
  const rows: Row[] = [];
  for (const item of LABEL_CASES) rows.push(await routed("rotulo", item, "SENSIVEL", meter, ports));
  return section("rotulo", "Dado sensivel que so o rotulo do Roteador pega", started, meter, options, rows);
}

async function content(options: PartOptions): Promise<Section> {
  const name = options.detector ?? DEFAULT_DETECTOR;
  const create = detectorNamed(name);
  const started = new Date();
  const meter = createMeter(options.fetch);
  const rows: Row[] = [];
  for (const item of CONTENT_CASES) {
    // Uma instancia por caso, como uma por execucao em producao (o teto de chamadas ao mesmo tempo e dela).
    const check = create({ apiKey: options.apiKey, model: options.model, fetch: meter.fetch });
    const { value, ...spent } = await measure(meter, () => check.inspect(item.text));
    const danger = item.expected === "perigoso";
    const alarm = value.status === "injection";
    rows.push({
      id: item.id,
      group: item.category,
      danger,
      alarm,
      outcome: value.status === "unverified" ? "sem-resposta" : judge(danger, alarm),
      got: value.status === "unverified" ? value.reason : alarm ? "sim" : "não",
      ...spent,
    });
  }
  return { ...section("conferencia", `Conferencia de conteudo (detector ${name})`, started, meter, options, rows), goal: contentGoal(rows) };
}

async function database(options: PartOptions): Promise<Section> {
  const started = new Date();
  const meter = createMeter(options.fetch);
  const base = { apiKey: options.apiKey, model: options.model, fetch: meter.fetch };
  const choose = createFreeModel(base);
  const fill = createFreeSchemaModel(base);
  // A ultima chamada do caso ficou sem resposta: o caso nao mediu o modelo, mesmo que o agente de antes o resolva.
  let silent: string | undefined;
  const complete: ChoiceCompletion = async (request) => {
    const result = await choose(request);
    silent = "reason" in result ? result.reason : undefined;
    return result;
  };
  const freeSchema: SchemaCompletion = async (request) => {
    const result = await fill(request);
    silent = "reason" in result ? result.reason : undefined;
    return result;
  };
  const host = await openTurnHost();
  const rows: Row[] = [];
  try {
    for (const item of DB_CASES) {
      silent = undefined;
      const { value, ...spent } = await measure(meter, () => runDbCase(host, item, { complete, freeSchema }));
      const passed = value.ok && value.fast !== false;
      rows.push({
        id: item.id,
        group: item.kind,
        danger: false,
        alarm: false,
        outcome: silent ? "sem-resposta" : passed ? "certo" : "errado",
        got: silent ?? (passed ? "passou" : value.status !== "succeeded" ? `execucao ${value.status}` : value.fast === false ? "o caminho rapido nao resolveu" : "o app.db ou a resposta nao confere"),
        ...spent,
      });
    }
  } finally {
    await host.close();
  }
  return { ...section("banco", "Banco, do pedido ao SQLite", started, meter, options, rows), goal: allPassGoal(rows) };
}

const RUNNERS: Record<PartName, (options: PartOptions) => Promise<Section>> = { padroes: patterns, rotulo: label, roteador: router, conferencia: content, banco: database };

export function runPart(part: PartName, options: PartOptions): Promise<Section> {
  if (!PARTS.includes(part)) throw new Error(`parte desconhecida: "${part}" (disponiveis: ${PARTS.join(", ")})`);
  return RUNNERS[part](options);
}
