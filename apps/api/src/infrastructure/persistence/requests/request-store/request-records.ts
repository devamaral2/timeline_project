import type { TokenUsage } from "../../../../api-core/agent/gateways/structured-completion.gateway";
import { agentProfileSchema } from "@repo/contracts/schemas";
import type {
  AgentProfileName,
  AgentRequestKind,
  AgentTraceDto,
  AgentTraceEntryDto,
  ModelSelection,
  RequestErrorCode,
  RequestQueryResult,
  RequestRoute,
  RequestScreenContext,
} from "@repo/contracts";
import { toProjectDto } from "../../../../api-core/dto/project.dto";
import type { RequestAgent } from "../../../../api-core/requests/request-steps";
import type {
  DispatchRecord,
  FailedStep,
  RequestRecord,
  RequestTarget,
  StepInput,
  StepRecord,
  StepEvent,
  StepThought,
} from "../../../../api-core/requests/request-store";
import { isChatKind } from "../../../../domain/agent-status";
import type { Situation } from "../../../../domain";
import { c, rowDecoder, sql } from "@repo/sqlite";
import { tasks } from "../../database/tables";
import { toProjectRef } from "../../projects/sqlite-project.query";
import { type EntryRow } from "./request-entries";
import { turnsOf } from "./request-turns";

/** O pedido com o projeto e a sessao: as chaves sao os apelidos de `REQUEST_SELECT`. */
export const requestRow = rowDecoder({
  id: tasks.columns.id,
  userId: tasks.columns.userId,
  kind: tasks.columns.kind,
  status: tasks.columns.status,
  situation: tasks.columns.situation,
  name: tasks.columns.name,
  data: tasks.columns.data,
  createdAt: tasks.columns.createdAt,
  updatedAt: tasks.columns.updatedAt,
  finishedAt: tasks.columns.finishedAt,
  sessionId: c.text.nullable(),
  projectId: c.text,
  projectName: c.text,
  projectPersonal: c.boolean,
  projectGlyph: c.text,
  projectGlyphChosen: c.boolean,
  projectHue: c.integer.nullable(),
  projectColor: c.text.nullable(),
});
export type RequestRow = ReturnType<typeof requestRow.decode>;
export type StepRow = ReturnType<typeof stepRow.decode>;

export const stepRow = rowDecoder({
  id: tasks.columns.id,
  status: tasks.columns.status,
  name: tasks.columns.name,
  data: tasks.columns.data,
  startedAt: tasks.columns.startedAt,
  finishedAt: tasks.columns.finishedAt,
});

// `tasks_requests_idx`: pedidos do usuario, nunca passos. O deploy e relatado pelo pipeline, nao pedido ao agente: fica
// fora da lista e do cancelamento (o `kind <> 'step'` continua no filtro para o indice parcial valer).
export const REQUEST_FILTER = sql`e.actor = 'agent' AND e.kind <> 'step' AND e.kind <> 'deploy' AND e.deleted_at IS NULL`;
export const REQUEST_SELECT = sql`
  SELECT e.id AS id, e.user_id AS "userId", e.kind AS kind, e.status AS status, e.situation AS situation, e.name AS name,
    e.data AS data, e.created_at AS "createdAt", e.updated_at AS "updatedAt", e.finished_at AS "finishedAt",
    s.from_task_id AS "sessionId", p.id AS "projectId", p.name AS "projectName", p.personal AS "projectPersonal",
    p.glyph AS "projectGlyph", p.glyph_chosen AS "projectGlyphChosen", p.hue AS "projectHue", p.color AS "projectColor"
  FROM tasks e
  JOIN projects p ON p.id = e.project_id
  LEFT JOIN task_task_relation s ON s.to_task_id = e.id AND s.relation = 'follow_up'`;

type RequestData = {
  route?: RequestRoute; context?: RequestScreenContext; target?: RequestTarget; forceFallback?: boolean; model?: ModelSelection;
  dispatch?: DispatchRecord; failedSteps?: FailedStep[]; errorCode?: RequestErrorCode;
  /** So na conversa: "Pular revisao"; ausente vale ligada. */
  skipReview?: boolean;
  /** So na conversa: "Guardada"; ausente vale desligada. */
  bookmarked?: boolean;
  /** So na conversa local (ADR 0032): a rota do primeiro turno e o id da sessao do Claude Code. */
  mode?: RequestRoute;
  sessionId?: string;
  /** So na execucao agendada (ADR 0036). */
  mayHaveActed?: boolean;
  /** So na execucao agendada (ADR 0038): a tarefa agendada dona da sessao do pi e o perfil que a executa direto. */
  scheduledTaskId?: string;
  agent?: AgentProfileName;
  /** So na conversa com o Claude Code da assinatura (ADR 0037): a sessao dele, que o turno seguinte retoma. */
  claudeSessionId?: string;
};

/**
 * O registro de um pedido. Numa conversa, o do turno `wanted` ou, sem ele, o turno em andamento (o mais antigo aberto)
 * ou o ultimo: o que e do turno (mensagem, resposta, rastro, status, erro, rota, despacho) vem das entradas dele e da
 * marca do fim, ou da tarefa quando o turno e o em andamento; o resto (titulo, projeto, modelo, situacao) e da conversa.
 */
export function toRequestRecord(row: RequestRow, allEntries: readonly EntryRow[], wanted?: string): RequestRecord {
  const rowData = (row.data ?? {}) as RequestData;
  let data = rowData;
  const bookmarked = data.bookmarked === true;
  const skipReview = data.skipReview !== false && !bookmarked;
  let entries = allEntries;
  let status = row.status as RequestRecord["status"];
  let finishedAt: Date | null = row.finishedAt;
  let situation = row.situation;
  let chat: { turnId: string; turnAt: Date } | undefined;

  if (isChatKind(row.kind)) {
    const turns = turnsOf(allEntries);
    const active = turns.find((turn) => !turn.closed);
    const turn = turns.find((candidate) => candidate.id === wanted) ?? active ?? turns.at(-1);
    if (turn) {
      const asked = turn.message.data as { route?: RequestRoute; context?: RequestScreenContext; forceFallback?: boolean };
      const ended = turn.closed?.data as (Omit<RequestData, "model"> & { status?: string; model?: ModelSelection | null }) | undefined;
      const { model: _model, ...own }: Omit<RequestData, "model"> & { model?: ModelSelection | null } =
        turn === active ? data : { ...ended, route: ended?.route ?? asked.route };
      // O turno terminado leva o modelo que a marca do fim guardou; a marca antiga, sem o campo, o da conversa.
      const model = ended && ended.model !== undefined ? ended.model : data.model;
      data = {
        ...own,
        ...(model ? { model } : {}),
        ...(asked.context ? { context: asked.context } : {}),
        ...(asked.forceFallback ? { forceFallback: true } : {}),
      };
      entries = turn.entries;
      // Um turno que espera atras de outro ainda nao comecou; o que terminou guarda o status do fim.
      status = (ended?.status ?? (turn === active ? row.status : "queued")) as RequestRecord["status"];
      finishedAt = turn.closed?.createdAt ?? null;
      if (turn !== turns.at(-1)) situation = null;
      chat = { turnId: turn.id, turnAt: turn.message.createdAt };
    }
  }

  const messages = entries.filter((entry) => entry.kind === "message");
  const thoughts = entries.filter((entry) => entry.kind === "thought");
  const traces = entries.filter((entry) => entry.kind === "trace");
  const measured = traces.find((entry) => entry.data.stage === "dispatch")?.data as { model?: string; latencyMs?: number } | undefined;
  const turn = traces.filter((entry) => entry.data.stage === "turn").at(-1)?.data as (Omit<AgentTraceDto, "entries"> & { stage?: string }) | undefined;
  const answer = messages.filter((entry) => entry.role === "agent").at(-1)?.content ?? undefined;
  const answerThought = thoughts.filter((entry) => entry.data.trace === undefined).at(-1)?.content ?? undefined;

  let trace: AgentTraceDto | undefined;
  if (turn) {
    const { stage: _stage, ...header } = turn;
    trace = {
      ...header,
      entries: thoughts.flatMap((entry) => (entry.data.trace ? [entry.data.trace as AgentTraceEntryDto] : [])),
    };
  }
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind as AgentRequestKind,
    route: data.route ?? "steps",
    status,
    title: row.name,
    project: toProjectDto(toProjectRef({
      id: row.projectId,
      name: row.projectName,
      personal: row.projectPersonal,
      glyph: row.projectGlyph,
      glyphChosen: row.projectGlyphChosen,
      hue: row.projectHue,
      color: row.projectColor,
    })),
    ...(situation ? { situation: situation as Situation } : {}),
    ...(isChatKind(row.kind) ? { skipReview, bookmarked } : {}),
    prompt: messages.find((entry) => entry.role === "user")?.content ?? "",
    ...(chat ?? {}),
    ...(isChatKind(row.kind) && rowData.mode === "local" && rowData.sessionId ? { localSessionId: rowData.sessionId } : {}),
    ...(typeof rowData.claudeSessionId === "string" ? { claudeSessionId: rowData.claudeSessionId } : {}),
    ...(data.context ? { context: data.context } : {}),
    ...(data.target ? { target: data.target } : {}),
    ...(data.forceFallback ? { forceFallback: true } : {}),
    ...(data.mayHaveActed ? { mayHaveActed: true } : {}),
    ...(typeof rowData.scheduledTaskId === "string" ? { scheduledTaskId: rowData.scheduledTaskId } : {}),
    ...(agentProfileSchema.safeParse(rowData.agent).success ? { profile: rowData.agent as AgentProfileName } : {}),
    ...(row.sessionId ? { sessionId: row.sessionId } : {}),
    ...(data.model ? { model: data.model } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(finishedAt ? { finishedAt } : {}),
    ...(data.dispatch
      ? { dispatch: { ...data.dispatch, ...(measured?.model ? { model: measured.model } : {}), ...(measured?.latencyMs !== undefined ? { latencyMs: measured.latencyMs } : {}) } }
      : {}),
    failedSteps: data.failedSteps ?? [],
    ...(data.errorCode ? { errorCode: data.errorCode } : {}),
    ...(answer ? { answer } : {}),
    ...(answerThought ? { answerThought } : {}),
    ...(trace ? { trace } : {}),
  };
}

export function toStepRecord(requestId: string, row: StepRow, entries: readonly EntryRow[]): StepRecord {
  const data = (row.data ?? {}) as { agent: RequestAgent; expected: StepRecord["expected"]; errorCode?: string };
  const given = entries.find((entry) => entry.kind === "input");
  const input: StepInput = (given?.data ?? {}) as StepInput;
  const thoughts = entries.filter((entry) => entry.kind === "thought").map((entry): StepThought => ({
    text: entry.content ?? "", at: String(entry.data.at ?? ""), ...(entry.data.model ? { model: String(entry.data.model) } : {}),
  }));
  const events = entries.flatMap((entry): StepEvent[] => {
    if (entry.kind !== "trace") return [];
    const at = String(entry.data.at ?? "");
    if (entry.data.stage === "tool") return [{ type: "tool", tool: String(entry.data.tool ?? ""), failed: entry.data.failed === true, at }];
    if (entry.data.stage === "compaction") return [{ type: "compaction", at }];
    return [];
  });
  const usages = entries.filter((entry) => entry.kind === "trace" && entry.data.stage === "usage");
  const costUsd = usages.reduce((sum, entry) => sum + Number(entry.data.costUsd ?? 0), 0);
  const usage: TokenUsage | undefined = usages.length > 0
    ? {
      input: usages.reduce((sum, entry) => sum + Number(entry.data.input ?? 0), 0),
      output: usages.reduce((sum, entry) => sum + Number(entry.data.output ?? 0), 0),
      ...(costUsd > 0 ? { costUsd: Math.round(costUsd * 1e8) / 1e8 } : {}),
    }
    : undefined;
  const timings = entries.filter((entry) => entry.kind === "trace" && entry.data.timings).at(-1)?.data.timings as Record<string, number> | undefined;
  const answer = entries.filter((entry) => entry.kind === "message" && entry.role === "agent").at(-1)?.content ?? undefined;
  const query = entries.find((entry) => entry.kind === "result" && entry.data.type === "query")?.data as
    | (RequestQueryResult & { type?: string })
    | undefined;
  return {
    id: row.id,
    requestId,
    agent: data.agent,
    label: row.name,
    expected: data.expected,
    status: row.status as StepRecord["status"],
    ...(data.errorCode ? { errorCode: data.errorCode } : {}),
    ...(Object.keys(input).length > 0 ? { input } : {}),
    ...(query ? { result: { columns: query.columns, rows: query.rows, truncated: query.truncated } } : {}),
    ...(row.startedAt ? { startedAt: row.startedAt } : {}),
    ...(row.finishedAt ? { finishedAt: row.finishedAt } : {}),
    ...(timings ? { timings } : {}),
    ...(thoughts.length > 0 ? { thoughts } : {}),
    ...(events.length > 0 ? { events } : {}),
    ...(usage ? { usage } : {}),
    ...(answer ? { answer } : {}),
  };
}
