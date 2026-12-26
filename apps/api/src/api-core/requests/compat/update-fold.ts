import type {
  AgentRunUpdateData,
  AgentRunUpdateType,
  ArtifactType,
  CacheTtlKind,
  ModelEffort,
  ModelProvider,
  RequestQueryResult,
  RequestStatus,
  TurnCacheSummaryDto,
} from "@repo/contracts";
import { type CompactionTrigger, parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { CompatUpdate } from "./ports";

/**
 * O log de uma execucao reduzido ao que o pedido mostra. Le o vocabulario de `@repo/contracts/agent-runs`; uma
 * atualizacao de tipo desconhecido ou de forma invalida e ignorada (o cliente tambem a ignora), nunca derruba a leitura.
 */

export interface FoldedStep {
  seq: number;
  id: string;
  agent: string;
  label: string;
  status: RequestStatus;
  errorCode?: string;
  result?: RequestQueryResult;
  startedAt: Date;
  finishedAt?: Date;
}

export interface FoldedTool {
  seq: number;
  id: string;
  name: string;
  status: "running" | "done" | "failed";
  startedAt: Date;
  finishedAt?: Date;
}

/** O que o modelo disse no meio do trabalho: uma mensagem do assistente que ainda chama ferramentas. */
export interface FoldedComment {
  seq: number;
  at: Date;
  text: string;
}

export interface FoldedTouch {
  kind: "task" | "artifact";
  id: string;
  name?: string;
  artifactType?: ArtifactType;
  operation: "create" | "update" | "delete";
  linkedTo: Array<{ kind: "task" | "artifact"; id: string }>;
}

export interface FoldedRouting {
  at: Date;
  data: AgentRunUpdateData<"routing.decision">;
}

export interface FoldedUsageRound {
  seq: number;
  at: Date;
  round: number;
  provider: ModelProvider;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
  costUsd: number;
  cacheSavingsUsd?: number;
  cacheReadSavingsUsd?: number;
  cacheWritePremiumUsd?: number;
  cacheTtlSeconds?: number;
  cacheExpiresAt?: string;
  cacheTtlKind?: CacheTtlKind;
  /** E a primeira chamada depois de uma compactacao: o cache do prompt recomecou. */
  afterCompaction?: boolean;
}

/** O contexto da execucao foi trocado por um resumo (`compaction`). */
export interface FoldedCompaction {
  seq: number;
  at: Date;
  tokensBefore: number;
  tokensAfter: number;
  trigger: CompactionTrigger;
}

/** Uma escrita externa (`external.write`): as atualizacoes da mesma chamada fundidas, com o desfecho mais recente. */
export interface FoldedExternalWrite {
  seq: number;
  at: Date;
  data: AgentRunUpdateData<"external.write">;
}

/** O gasto das chamadas que fizeram o resumo das compactacoes: soma nos totais do turno, mas nao e rodada nem cache. */
export interface FoldedCompactionUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface FoldedUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
  costUsd: number;
  savingsUsd?: number;
  readSavingsUsd?: number;
  writePremiumUsd?: number;
  calls: number;
  rounds: FoldedUsageRound[];
  /** O provedor e o modelo da ultima chamada. */
  last?: { provider: ModelProvider; model: string };
}

export interface FoldedUpdates {
  steps: FoldedStep[];
  tools: FoldedTool[];
  comments: FoldedComment[];
  /** O raciocinio de cada mensagem do assistente que pensou, na ordem do log (a mesma forma de um comentario). */
  thoughts: FoldedComment[];
  touched: FoldedTouch[];
  routing?: FoldedRouting;
  usage: FoldedUsage;
  compactions: FoldedCompaction[];
  compactionUsage: FoldedCompactionUsage;
  writes: FoldedExternalWrite[];
  answeredBy?: { provider: ModelProvider; model: string; effort: ModelEffort };
  /** A ultima frase de andamento que o handler publicou. */
  progress?: string;
  title?: string;
  /** A resposta: a ultima mensagem do assistente que nao chama ferramenta; sem ela, o texto transmitido depois da ultima mensagem. */
  answer?: string;
}

function typed<T extends AgentRunUpdateType>(update: CompatUpdate, type: T): AgentRunUpdateData<T> | undefined {
  if (update.type !== type) return undefined;
  const parsed = parseAgentRunUpdateData(type, update.data);
  return parsed?.success ? (parsed.data as AgentRunUpdateData<T>) : undefined;
}

const sameRef = (a: { kind: string; id: string }, b: { kind: string; id: string }) => a.kind === b.kind && a.id === b.id;

/** Repetir o toque na mesma entidade a funde: criar e depois alterar segue `create`; apagar vale por ultimo; os vinculos somam. */
function mergeTouch(into: FoldedTouch, next: FoldedTouch): void {
  if (next.operation === "delete") into.operation = "delete";
  else if (into.operation === "delete") into.operation = next.operation;
  else if (into.operation !== "create") into.operation = next.operation;
  if (next.name) into.name = next.name;
  if (next.artifactType) into.artifactType = next.artifactType;
  for (const link of next.linkedTo) if (!into.linkedTo.some((known) => sameRef(known, link))) into.linkedTo.push(link);
}

export function foldUpdates(updates: readonly CompatUpdate[]): FoldedUpdates {
  const folded: FoldedUpdates = {
    steps: [], tools: [], comments: [], thoughts: [], touched: [], compactions: [], writes: [],
    compactionUsage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
      costUsd: 0,
      calls: 0,
      rounds: [],
    },
  };
  let streamed = "";
  for (const update of updates) {
    switch (update.type) {
      case "step.started":
      case "step.finished": {
        const data = typed(update, update.type);
        if (!data) break;
        const known = folded.steps.find((step) => step.id === data.id);
        const step = known ?? { seq: update.seq, id: data.id, agent: data.agent, label: data.label, status: data.status, startedAt: update.at };
        if (!known) folded.steps.push(step);
        step.agent = data.agent;
        step.label = data.label;
        step.status = data.status;
        if (data.errorCode) step.errorCode = data.errorCode;
        if (data.result) step.result = data.result;
        if (update.type === "step.finished") step.finishedAt = update.at;
        break;
      }
      case "tool.started": {
        const data = typed(update, "tool.started");
        if (data && !folded.tools.some((tool) => tool.id === data.toolCallId)) {
          folded.tools.push({ seq: update.seq, id: data.toolCallId, name: data.name, status: "running", startedAt: update.at });
        }
        break;
      }
      case "tool.finished": {
        const data = typed(update, "tool.finished");
        if (!data) break;
        let tool = folded.tools.find((known) => known.id === data.toolCallId);
        if (!tool) {
          tool = { seq: update.seq, id: data.toolCallId, name: data.name, status: "running", startedAt: update.at };
          folded.tools.push(tool);
        }
        tool.status = data.isError ? "failed" : "done";
        tool.finishedAt = update.at;
        break;
      }
      case "message": {
        const data = typed(update, "message");
        if (data?.role !== "assistant") break;
        streamed = "";
        // Antes do texto: uma rodada que so pensa e chama uma ferramenta vem sem texto, e o raciocinio dela conta.
        if (data.thinking?.trim()) folded.thoughts.push({ seq: update.seq, at: update.at, text: data.thinking });
        if (!data.text.trim()) break;
        if (data.toolCalls?.length) folded.comments.push({ seq: update.seq, at: update.at, text: data.text });
        else folded.answer = data.text;
        break;
      }
      case "text": {
        const data = typed(update, "text");
        if (data) streamed += data.delta;
        break;
      }
      case "entity.touched": {
        const data = typed(update, "entity.touched");
        if (!data) break;
        const touch: FoldedTouch = {
          kind: data.kind, id: data.id, operation: data.operation, linkedTo: [...data.linkedTo],
          ...(data.name ? { name: data.name } : {}),
          ...(data.artifactType ? { artifactType: data.artifactType } : {}),
        };
        const known = folded.touched.find((item) => sameRef(item, touch));
        if (known) mergeTouch(known, touch);
        else folded.touched.push(touch);
        break;
      }
      case "routing.decision": {
        const data = typed(update, "routing.decision");
        if (data) folded.routing = { at: update.at, data };
        break;
      }
      case "usage": {
        const data = typed(update, "usage");
        if (!data) break;
        if (data.purpose === "compaction") {
          // A chamada do resumo gasta, mas nao e uma rodada do agente: nao entra na conta do cache nem na lista de rodadas.
          folded.compactionUsage.inputTokens += data.inputTokens;
          folded.compactionUsage.outputTokens += data.outputTokens;
          folded.compactionUsage.costUsd += data.costUsd;
          break;
        }
        const cacheRead = data.cacheReadTokens ?? 0;
        const cacheWrite = data.cacheWriteTokens ?? 0;
        const cacheWrite1h = data.cacheWrite1hTokens ?? 0;
        folded.usage.inputTokens += data.inputTokens;
        folded.usage.outputTokens += data.outputTokens;
        folded.usage.cacheReadTokens += cacheRead;
        folded.usage.cacheWriteTokens += cacheWrite;
        folded.usage.cacheWrite1hTokens += cacheWrite1h;
        folded.usage.costUsd += data.costUsd;
        if (data.cacheSavingsUsd !== undefined) {
          folded.usage.savingsUsd = (folded.usage.savingsUsd ?? 0) + data.cacheSavingsUsd;
        }
        if (data.cacheReadSavingsUsd !== undefined) {
          folded.usage.readSavingsUsd = (folded.usage.readSavingsUsd ?? 0) + data.cacheReadSavingsUsd;
        }
        if (data.cacheWritePremiumUsd !== undefined) {
          folded.usage.writePremiumUsd = (folded.usage.writePremiumUsd ?? 0) + data.cacheWritePremiumUsd;
        }
        folded.usage.calls += 1;
        folded.usage.last = { provider: data.provider, model: data.model };
        folded.usage.rounds.push({
          seq: update.seq,
          at: update.at,
          round: data.round ?? folded.usage.calls,
          provider: data.provider,
          model: data.model,
          inputTokens: data.inputTokens,
          outputTokens: data.outputTokens,
          cacheReadTokens: cacheRead,
          cacheWriteTokens: cacheWrite,
          cacheWrite1hTokens: cacheWrite1h,
          costUsd: data.costUsd,
          ...(data.cacheSavingsUsd !== undefined ? { cacheSavingsUsd: data.cacheSavingsUsd } : {}),
          ...(data.cacheReadSavingsUsd !== undefined ? { cacheReadSavingsUsd: data.cacheReadSavingsUsd } : {}),
          ...(data.cacheWritePremiumUsd !== undefined ? { cacheWritePremiumUsd: data.cacheWritePremiumUsd } : {}),
          ...(data.cacheTtlSeconds !== undefined ? { cacheTtlSeconds: data.cacheTtlSeconds } : {}),
          ...(data.cacheExpiresAt !== undefined ? { cacheExpiresAt: data.cacheExpiresAt } : {}),
          ...(data.cacheTtlKind !== undefined ? { cacheTtlKind: data.cacheTtlKind } : {}),
          ...(data.afterCompaction ? { afterCompaction: true } : {}),
        });
        break;
      }
      case "compaction": {
        const data = typed(update, "compaction");
        if (data) folded.compactions.push({ seq: update.seq, at: update.at, ...data });
        break;
      }
      case "external.write": {
        const data = typed(update, "external.write");
        if (!data) break;
        const known = folded.writes.find((write) => write.data.toolCallId === data.toolCallId);
        if (known) known.data = { ...known.data, ...data };
        else folded.writes.push({ seq: update.seq, at: update.at, data });
        break;
      }
      case "answered.by": {
        const data = typed(update, "answered.by");
        if (data) folded.answeredBy = data;
        break;
      }
      case "progress": {
        const data = typed(update, "progress");
        if (data) folded.progress = data.text;
        break;
      }
      case "title": {
        const data = typed(update, "title");
        if (data) folded.title = data.text;
        break;
      }
      default:
        break;
    }
  }
  // A resposta que so chegou como texto transmitido (nenhuma mensagem fechou depois dele).
  if (folded.answer === undefined && streamed.trim()) folded.answer = streamed;
  return folded;
}

/** Agrega o resumo de cache do turno a partir das rodadas acumuladas no log. */
export function cacheSummaryOf(usage: FoldedUsage): TurnCacheSummaryDto | undefined {
  if (usage.calls === 0 || usage.inputTokens + usage.outputTokens === 0) return undefined;
  const lastRound = usage.rounds.at(-1);
  const lastCached = [...usage.rounds]
    .reverse()
    .find((round) => round.cacheReadTokens > 0 || round.cacheWriteTokens > 0 || round.cacheTtlKind !== undefined);
  const cachedTokens = lastRound ? lastRound.cacheReadTokens + lastRound.cacheWriteTokens : 0;
  const uncachedInputTokens = Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens);
  const hitRate = usage.inputTokens > 0 ? usage.cacheReadTokens / usage.inputTokens : undefined;

  return {
    rounds: usage.calls,
    inputTokens: usage.inputTokens,
    uncachedInputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    cacheWrite1hTokens: usage.cacheWrite1hTokens,
    cachedTokens,
    ...(hitRate !== undefined ? { hitRate } : {}),
    costUsd: usage.costUsd,
    ...(usage.savingsUsd !== undefined ? { savingsUsd: usage.savingsUsd } : {}),
    ...(usage.readSavingsUsd !== undefined ? { readSavingsUsd: usage.readSavingsUsd } : {}),
    ...(usage.writePremiumUsd !== undefined ? { writePremiumUsd: usage.writePremiumUsd } : {}),
    ...(lastCached?.cacheTtlSeconds !== undefined ? { ttlSeconds: lastCached.cacheTtlSeconds } : {}),
    ...(lastCached?.cacheExpiresAt !== undefined ? { expiresAt: lastCached.cacheExpiresAt } : {}),
    ...(lastCached?.cacheTtlKind !== undefined ? { ttlKind: lastCached.cacheTtlKind } : {}),
  };
}
