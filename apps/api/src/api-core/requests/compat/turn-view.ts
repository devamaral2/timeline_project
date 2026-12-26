import type {
  AgentTraceDto, AnswerToInput, LocalResponderDto, ModelSelection, RequestEntityDto, RequestErrorCode, RequestRoute, RequestScheduledTaskDto, RequestStatus, RequestStepDto,
  TurnAgentDto, TurnCacheSummaryDto, TurnOptionDto, TurnResponderDto,
} from "@repo/contracts";
import { answerToSchema } from "@repo/contracts/schemas";
import { promptInjectionRunText, ROUTER_SENSITIVE_DATA_TEXT, sensitiveDataSavedText } from "@repo/contracts";
import { parseSensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { entityKey, type CompatAgent, type CompatRun, type CompatUpdate, type EntityRef, type RequestAppData } from "./ports";
import { localOf, localResponderOf } from "../../local-chat/local-responder";
import { modelOf, shapeOf, textOf, type RequestShape } from "./request-shape";
import { isOpenRequestStatus, requestStatusOf } from "./status-map";
import { CANCELLING_PROGRESS, ENTITY_LABELS, errorCodeOf, modelErrorTextOf, REQUEST_FAILED_TEXT, stepFailureText, toolLabel } from "./texts";
import { buildTrace, type TraceTool } from "./trace-builder";
import { cacheSummaryOf, foldUpdates, type FoldedTouch, type FoldedUpdates } from "./update-fold";

/** O texto da recusa que o worker guardou; sem o tipo (o rotulo da roteadora), o que nao promete que nada foi gravado. */
function refusalTextOf(error: string | null): string {
  const kind = parseSensitiveDataMessage(error ?? "");
  return kind === UNTYPED_SENSITIVE_KIND ? ROUTER_SENSITIVE_DATA_TEXT : sensitiveDataSavedText(kind);
}

/** O motivo que o proprio erro da execucao guarda, no lugar da resposta: a recusa, o conteudo barrado e o erro do modelo. */
function reasonOf(errorCode: RequestErrorCode | undefined, error: string | null): string | undefined {
  if (errorCode === "sensitive_data") return refusalTextOf(error);
  if (errorCode === "prompt_injection") return promptInjectionRunText(error ?? "");
  return modelErrorTextOf(errorCode, error);
}

/**
 * Tudo o que um turno (uma execucao) mostra: a base de `RequestTurnDto` e do espelho dele em `RequestDto`. `trace` so vem
 * quando pedido (a lista de pedidos nao o leva).
 */
export interface TurnView {
  run: CompatRun;
  shape: RequestShape;
  /** O `clientMessageId` do turno; sem ele, o id da execucao. */
  id: string;
  route: RequestRoute;
  status: RequestStatus;
  text?: string;
  createdAt: Date;
  finishedAt?: Date;
  steps: RequestStepDto[];
  entities: RequestEntityDto[];
  scheduledTasks?: RequestScheduledTaskDto[];
  message?: string;
  /** O texto que o modelo do computador escreveu ate agora, enquanto o turno esta aberto (so o `local-model`, ADR 0093). */
  draft?: string;
  errorCode?: RequestErrorCode;
  progress?: string;
  trace?: AgentTraceDto;
  answeredBy?: TurnResponderDto;
  /** Na conversa local, o programa da maquina que respondeu e o modelo do turno. */
  local?: LocalResponderDto;
  /** O agente da pessoa que o Roteador escolheu para o turno. */
  agent?: TurnAgentDto;
  /** As respostas prontas da pergunta do Roteador; a pergunta e a `message`. */
  options?: TurnOptionDto[];
  /** A pergunta que o turno responde, quando ele nasceu de uma opcao tocada. */
  answerTo?: AnswerToInput;
  /** O turno que o produto abriu depois da decisao dos pedidos de aprovacao: o texto dele nao e da pessoa. */
  continuation?: true;
  cache?: TurnCacheSummaryDto;
  model?: ModelSelection;
  /** O titulo que a execucao publicou (`title`), para quem nao tem conversa. */
  title?: string;
}

interface LocalTraceItem {
  tool: string;
  summary?: string;
}

interface LocalUsage {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}

const localTrace = (run: CompatRun): LocalTraceItem[] => {
  const trace = (run.payload as { trace?: unknown } | null)?.trace;
  return Array.isArray(trace) ? (trace as LocalTraceItem[]) : [];
};

/** As ferramentas do turno: as do log e, no turno local, as que o desktop relatou (ja feitas, sem horario proprio). */
function toolsOf(run: CompatRun, folded: FoldedUpdates): TraceTool[] {
  if (run.kind === "local-chat-turn") {
    return localTrace(run).map((item, index) => ({
      seq: index + 1, id: `${run.id}-tool-${index + 1}`, name: item.tool, status: "done" as const, startedAt: run.createdAt,
      ...(item.summary ? { summary: item.summary } : {}),
    }));
  }
  return folded.tools;
}

const STEP_OF_TOOL: Record<TraceTool["status"], RequestStatus> = { running: "running", done: "completed", failed: "failed" };

function stepsOf(folded: FoldedUpdates, tools: readonly TraceTool[]): RequestStepDto[] {
  if (folded.steps.length > 0) {
    return folded.steps.map((step) => ({
      id: step.id, agent: step.agent, label: step.label, status: step.status,
      ...(step.errorCode ? { errorCode: step.errorCode } : {}),
      ...(step.result ? { result: step.result } : {}),
    }));
  }
  // Sem passos gravados (o modo modelo e a conversa local), o que o agente fez sao as ferramentas que usou.
  return tools.map((tool) => ({ id: tool.id, agent: tool.name, label: toolLabel(tool.name), status: STEP_OF_TOOL[tool.status] }));
}

async function entitiesOf(run: CompatRun, folded: FoldedUpdates, app: RequestAppData): Promise<RequestEntityDto[]> {
  const created = await app.createdByRun(run.userId, run.id);
  const items: FoldedTouch[] = [...folded.touched];
  const known = new Set(items.map((item) => entityKey(item)));
  const add = (kind: "task" | "artifact", ids: readonly string[]) => {
    for (const id of ids) {
      if (known.has(entityKey({ kind, id }))) continue;
      known.add(entityKey({ kind, id }));
      items.push({ kind, id, operation: "create", linkedTo: [] });
    }
  };
  add("task", created.tasks);
  add("artifact", created.artifacts);
  if (items.length === 0) return [];
  const described = await app.describe(run.userId, items.map((item): EntityRef => ({ kind: item.kind, id: item.id })));
  return items.map((item) => {
    const now = described.get(entityKey(item));
    // O que foi apagado so tem o nome que o turno guardou; o resto mostra o de hoje.
    const name = (item.operation === "delete" ? item.name ?? now?.name : now?.name ?? item.name) ?? ENTITY_LABELS[item.kind];
    const artifactType = now?.artifactType ?? item.artifactType;
    return {
      kind: item.kind, id: item.id, name,
      ...(item.kind === "artifact" && artifactType ? { artifactType } : {}),
      operation: item.operation,
      linkedTo: item.linkedTo.map((link) => ({ kind: link.kind, id: link.id })),
    };
  });
}

function messageOf(run: CompatRun, folded: FoldedUpdates, status: RequestStatus, steps: readonly RequestStepDto[]): string | undefined {
  // Aberto e andando, a resposta ainda e rascunho: so a que espera a pessoa (`waiting`) e os fins mostram mensagem.
  if (status === "queued" || status === "running") return undefined;
  const local = (run.payload as { answer?: unknown } | null)?.answer;
  const answer = folded.answer ?? (typeof local === "string" && local.length > 0 ? local : undefined);
  if (answer) return answer;
  if (status !== "failed") return undefined;
  const failed = steps.filter((step) => step.status === "failed");
  return failed.length > 0 ? failed.map((step) => stepFailureText(step.label)).join("\n") : REQUEST_FAILED_TEXT;
}

/** O rascunho de um turno local ainda aberto: o fim o troca pela resposta (`message`), e uma pergunta (`waiting`) nao tem rascunho. */
function draftOf(run: CompatRun, status: RequestStatus): string | undefined {
  if (run.kind !== "local-chat-turn" || (status !== "queued" && status !== "running")) return undefined;
  const draft = (run.payload as { draft?: unknown } | null)?.draft;
  return typeof draft === "string" && draft.length > 0 ? draft : undefined;
}

function progressOf(run: CompatRun, folded: FoldedUpdates, status: RequestStatus, steps: readonly RequestStepDto[]): string | undefined {
  if (status !== "queued" && status !== "running") return undefined;
  if (run.cancelRequested) return CANCELLING_PROGRESS;
  return folded.progress ?? steps.filter((step) => step.status === "running").at(-1)?.label;
}

function responderOf(
  run: CompatRun, folded: FoldedUpdates, status: RequestStatus, route: RequestRoute, local: LocalResponderDto | undefined,
): TurnResponderDto | undefined {
  // Na conversa local, quem respondeu vem do programa e do modelo que o desktop relatou.
  if (route === "local") return local ? localResponderOf(local) : undefined;
  if (folded.answeredBy) return folded.answeredBy;
  if (folded.usage.last) return { provider: folded.usage.last.provider, model: folded.usage.last.model };
  const chosen = modelOf(run);
  if (route === "model" && chosen && status !== "queued") return { provider: chosen.provider, model: chosen.model };
  return undefined;
}

/** O agente da pessoa pelo retrato que a decisao do Roteador guardou: o nome e o icone da epoca. */
function agentOf(folded: FoldedUpdates): TurnAgentDto | undefined {
  const agent = folded.routing?.data.agent;
  return agent ? { id: agent.id, name: agent.name, icon: agent.icon } : undefined;
}

function usageOf(run: CompatRun, folded: FoldedUpdates): { inputTokens: number; outputTokens: number; costUsd: number } {
  if (run.kind !== "local-chat-turn") {
    // O resumo de uma compactacao gasta tokens e dinheiro do turno, mesmo sem ser rodada.
    const { inputTokens, outputTokens, costUsd } = folded.compactionUsage;
    return {
      inputTokens: folded.usage.inputTokens + inputTokens,
      outputTokens: folded.usage.outputTokens + outputTokens,
      costUsd: folded.usage.costUsd + costUsd,
    };
  }
  const usage = ((run.payload as { usage?: LocalUsage } | null)?.usage ?? {}) as LocalUsage;
  return { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0, costUsd: usage.costUsd ?? 0 };
}

export interface TurnInput {
  run: CompatRun;
  updates: readonly CompatUpdate[];
  agent?: CompatAgent;
  scheduledTasks?: RequestScheduledTaskDto[];
  withTrace: boolean;
}

/** Monta o turno de uma execucao que e um pedido (`shapeOf` definido); `undefined` para a que nao e. */
export async function buildTurn(input: TurnInput, app: RequestAppData): Promise<TurnView | undefined> {
  const { run } = input;
  const shape = shapeOf(run);
  if (!shape) return undefined;
  const folded = foldUpdates(input.updates);
  const status = requestStatusOf(run.status, run.phase);
  const text = textOf(run, input.agent);
  const tools = toolsOf(run, folded);
  const steps = stepsOf(folded, tools);
  const entities = await entitiesOf(run, folded, app);
  const errorCode = errorCodeOf(status, run.error);
  // A recusa do worker chega as telas com o mesmo texto da recusa da API, com o tipo que o erro da execucao guarda; o
  // conteudo barrado, com de onde ele veio; o erro do modelo da pessoa (sem chave, recusada, aposentado), com o texto
  // proprio, que a tela transforma em atalho.
  const message = reasonOf(errorCode, run.error) ?? messageOf(run, folded, status, steps);
  const progress = progressOf(run, folded, status, steps);
  const draft = draftOf(run, status);
  const local = shape.route === "local" ? localOf(run) : undefined;
  const answeredBy = responderOf(run, folded, status, shape.route, local);
  const agent = agentOf(folded);
  // Sem a pergunta na tela (ou com a execucao falhada) as opcoes nao tem a que responder.
  const options = message && !errorCode ? folded.routing?.data.question?.options : undefined;
  const cache = run.kind === "local-chat-turn" ? undefined : cacheSummaryOf(folded.usage);
  const finished = !isOpenRequestStatus(status) && run.finishedAt ? run.finishedAt : undefined;
  const model = modelOf(run);
  const continuation = Boolean((run.payload as { continues?: unknown } | null)?.continues);
  const context = (run.payload as { context?: { screen?: string; entityId?: string } } | null)?.context;
  const answerTo = answerToSchema.safeParse((run.payload as { answerTo?: unknown } | null)?.answerTo).data;
  const trace = input.withTrace
    ? buildTrace({
      runId: run.id, route: shape.route, status, text, ...(context ? { context } : {}), createdAt: run.createdAt, finishedAt: finished,
      folded, tools, entities, message, answeredBy, local, usage: usageOf(run, folded), cache,
    })
    : undefined;
  return {
    run, shape, id: run.turnId ?? run.id, route: shape.route, status,
    ...(text ? { text } : {}),
    createdAt: run.createdAt,
    ...(finished ? { finishedAt: finished } : {}),
    steps, entities,
    ...(input.scheduledTasks?.length ? { scheduledTasks: input.scheduledTasks } : {}),
    ...(message ? { message } : {}),
    ...(draft ? { draft } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(progress ? { progress } : {}),
    ...(trace ? { trace } : {}),
    ...(answeredBy ? { answeredBy } : {}),
    ...(local ? { local } : {}),
    ...(agent ? { agent } : {}),
    ...(options ? { options } : {}),
    ...(answerTo ? { answerTo } : {}),
    ...(continuation ? { continuation } : {}),
    ...(cache ? { cache } : {}),
    ...(model ? { model } : {}),
    ...(folded.title ? { title: folded.title } : {}),
  };
}
