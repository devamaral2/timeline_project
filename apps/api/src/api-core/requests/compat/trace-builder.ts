import type { LocalResponderDto,
  AgentTraceDto, AgentTraceEntryDto, AgentTraceField, AgentTraceSection, AgentTraceStatus, CacheTtlKind, ModelProvider,
  RequestEntityDto, RequestRoute, RequestStatus, TurnCacheSummaryDto,
} from "@repo/contracts";
import { COMPACTION_TRIGGER_LABELS, compactionLine } from "@repo/contracts/agent-runs";
import type { FoldedCompaction, FoldedUpdates, FoldedUsageRound } from "./update-fold";
import { isFinalRequestStatus, isOpenRequestStatus } from "./status-map";
import { PROVIDER_NAMES, ROUTE_LABELS, ROUTING_SOURCE_LABELS, toolLabel } from "./texts";

const MAX_TEXT = 4_000;
/**
 * O raciocinio do modelo tem teto proprio: o resumo da Anthropic cabe em poucos milhares de caracteres, mas o texto bruto de
 * um modelo como o DeepSeek passa de 7 mil ja no esforco alto. 20 mil (perto de 5 mil tokens) o mostra inteiro sem deixar a
 * conversa pesada, ja que o rastro de cada turno volta em `GET /api/requests/{id}`; o texto completo fica no log da execucao.
 */
const MAX_THOUGHT = 20_000;
const MAX_SUMMARY = 160;
const RESULT_PREVIEW_ROWS = 10;

const clip = (text: string, max = MAX_TEXT): string => (text.length > max ? `${text.slice(0, max)}…` : text);
const firstLine = (text: string): string => clip(text.trim().split("\n", 1)[0] ?? "", MAX_SUMMARY);
const percent = (value: number): string => `${Math.round(value * 100)}%`;
const count = (value: number): string => value.toLocaleString("pt-BR");
const usd = (value: number): string => `US$ ${value.toFixed(4).replace(".", ",")}`;
const signedUsd = (value: number): string => `${value >= 0 ? "+" : "-"}${usd(Math.abs(value))}`;
const traceClock = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "America/Sao_Paulo",
});

function formatTtlSeconds(seconds: number): string {
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

function formatTtlValue(input: { ttlSeconds?: number; expiresAt?: string; ttlKind?: CacheTtlKind }): string | undefined {
  if (input.ttlKind === "provider_managed") return "Dinâmico (provedor)";
  if (!input.expiresAt && input.ttlSeconds === undefined) return undefined;
  const estPrefix = input.ttlKind === "estimated" ? "~" : "";
  const clock = input.expiresAt ? (() => {
    const parsed = new Date(input.expiresAt);
    return Number.isNaN(parsed.getTime()) ? input.expiresAt : traceClock.format(parsed);
  })() : undefined;
  const dur = input.ttlSeconds !== undefined
    ? `${input.ttlKind === "estimated" ? "est. " : ""}${formatTtlSeconds(input.ttlSeconds)}`
    : undefined;
  if (clock && dur) return `${estPrefix}${clock} (${dur})`;
  return clock ? `${estPrefix}${clock}` : dur;
}

/** "850 ms" ou "1,2 s": o rotulo pronto, como todo texto do rastro. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
}

const duration = (from: Date | undefined, to: Date | undefined): number | undefined =>
  from && to ? Math.max(0, to.getTime() - from.getTime()) : undefined;

const STEP_TRACE_STATUS: Record<RequestStatus, AgentTraceStatus> = {
  queued: "pending", waiting: "pending", running: "running", completed: "done",
  failed: "failed", cancelled: "failed", interrupted: "failed",
};

/** Uma chamada de ferramenta que o turno fez: as do log e, no turno local, as que o desktop relatou. */
export interface TraceTool {
  seq: number;
  id: string;
  name: string;
  status: "running" | "done" | "failed";
  startedAt: Date;
  finishedAt?: Date;
  summary?: string;
}

export interface TraceInput {
  runId: string;
  route: RequestRoute;
  status: RequestStatus;
  text: string | undefined;
  context?: { screen?: string; entityId?: string };
  createdAt: Date;
  finishedAt: Date | undefined;
  folded: FoldedUpdates;
  tools: readonly TraceTool[];
  entities: readonly RequestEntityDto[];
  message: string | undefined;
  answeredBy: { provider: ModelProvider; model?: string } | undefined;
  local?: LocalResponderDto;
  /** Tokens e custo, de quem os tiver (o log, ou o que o desktop relatou). */
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
  cache?: TurnCacheSummaryDto;
}

function requestEntry(input: TraceInput): AgentTraceEntryDto {
  const fields: AgentTraceField[] = [];
  if (input.context?.screen) fields.push({ label: "Tela", value: input.context.screen });
  if (input.context?.entityId) fields.push({ label: "Registro aberto", value: input.context.entityId });
  const text = input.text ?? "";
  return {
    id: `${input.runId}-request`, kind: "request", label: "Pedido", summary: firstLine(text), status: "done",
    startedAt: input.createdAt.toISOString(),
    ...(fields.length > 0 ? { fields } : {}),
    sections: [{ title: "Mensagem", text: clip(text) }],
    raw: { prompt: clip(text), context: input.context ?? null },
  };
}

function routingEntry(input: TraceInput): AgentTraceEntryDto | undefined {
  const base = { id: `${input.runId}-routing`, kind: "routing" as const, label: "Roteamento do pedido" };
  const routing = input.folded.routing;
  if (!routing) {
    // Ainda escolhendo: so a rota por passos passa pela roteadora.
    if (input.route === "steps" && input.folded.steps.length === 0 && (input.status === "queued" || input.status === "running")) {
      return { ...base, status: "running", summary: "Entendendo o pedido", startedAt: input.createdAt.toISOString() };
    }
    return undefined;
  }
  const { data } = routing;
  // No destino `agent` quem responde e um agente da pessoa ou a Conversa: e isso que o resumo diz. Os logs de antes dos
  // agentes (ferramentas, `jev`, `bonsai`) seguem dizendo o destino: quem rodou ali foi um papel.
  const beforeAgents = data.tools !== undefined || data.source === "jev" || data.source === "bonsai";
  const answering = data.destination === "agent" && !beforeAgents ? (data.agent?.name ?? "Conversa") : undefined;
  const chosen = answering ? `Agente: ${answering}` : `Destino: ${ROUTE_LABELS[data.destination] ?? data.destination}`;
  const fields: AgentTraceField[] = [];
  if (data.model) fields.push({ label: "Modelo", value: data.model });
  fields.push({ label: "Latência", value: formatDuration(data.latencyMs) });
  fields.push({ label: "Destino", value: ROUTE_LABELS[data.destination] ?? data.destination });
  if (answering) fields.push({ label: "Agente", value: answering });
  fields.push({ label: "Origem", value: ROUTING_SOURCE_LABELS[data.source] ?? data.source });
  if (data.reason) fields.push({ label: "Motivo", value: data.reason });
  const answers = Object.entries(data.answers).map(
    ([name, answer]) => `${name}: ${answer.choice} · confiança ${percent(answer.confidence)} · probabilidade ${percent(answer.probability)}`,
  );
  return {
    ...base, status: "done",
    ...(data.model ? { source: data.model } : {}),
    summary: chosen,
    startedAt: routing.at.toISOString(),
    durationMs: data.latencyMs,
    fields,
    ...(answers.length > 0 ? { sections: [{ title: "Respostas do roteador", text: answers.join("\n"), code: true }] } : {}),
    raw: data,
  };
}

function stepEntry(step: FoldedUpdates["steps"][number]): AgentTraceEntryDto {
  const durationMs = duration(step.startedAt, step.finishedAt);
  const fields: AgentTraceField[] = [];
  if (step.errorCode) fields.push({ label: "Erro", value: step.errorCode });
  if (durationMs !== undefined) fields.push({ label: "Tempo do agente", value: formatDuration(durationMs) });
  const sections: AgentTraceSection[] = [];
  if (step.result) {
    sections.push({
      title: "Resultado da consulta", code: true,
      text: clip(JSON.stringify({ columns: step.result.columns, rows: step.result.rows.slice(0, RESULT_PREVIEW_ROWS) }, null, 2)),
    });
  }
  const summary = step.status === "failed" ? `Falhou: ${step.errorCode ?? "internal"}`
    : step.result ? `${step.result.rows.length} ${step.result.rows.length === 1 ? "linha" : "linhas"}${step.result.truncated ? " (cortado)" : ""}`
      : undefined;
  return {
    id: step.id, kind: "agent", label: step.label, source: step.agent, status: STEP_TRACE_STATUS[step.status],
    ...(summary ? { summary } : {}),
    startedAt: step.startedAt.toISOString(),
    ...(durationMs !== undefined ? { durationMs } : {}),
    fields,
    ...(sections.length > 0 ? { sections } : {}),
    raw: {
      id: step.id, agent: step.agent, status: step.status, errorCode: step.errorCode ?? null,
      result: step.result ? { columns: step.result.columns, rows: step.result.rows.length, truncated: step.result.truncated } : null,
    },
  };
}

function toolEntry(tool: TraceTool): AgentTraceEntryDto {
  const durationMs = duration(tool.startedAt, tool.finishedAt);
  return {
    id: tool.id, kind: "tool", label: toolLabel(tool.name), source: tool.name,
    status: tool.status === "done" ? "done" : tool.status === "failed" ? "failed" : "running",
    ...(tool.summary ? { summary: firstLine(tool.summary) } : {}),
    startedAt: tool.startedAt.toISOString(),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(tool.summary ? { sections: [{ title: "Resumo", text: clip(tool.summary), code: true }] } : {}),
  };
}

function answerEntry(input: TraceInput): AgentTraceEntryDto | undefined {
  if (isOpenRequestStatus(input.status)) return undefined;
  const failed = input.status !== "completed";
  const fields: AgentTraceField[] = [{ label: "Registros", value: String(input.entities.length) }];
  const sections: AgentTraceSection[] = input.message ? [{ title: "Mensagem", text: clip(input.message) }] : [];
  const links = new Set(input.entities.flatMap((entity) => entity.linkedTo.map((link) => `${entity.id}>${link.id}`))).size;
  if (links > 0) fields.push({ label: "Vínculos", value: String(links) });
  return {
    id: `${input.runId}-answer`, kind: "answer",
    label: input.status === "cancelled" ? "Cancelado" : input.status === "interrupted" ? "Interrompido" : failed ? "Encerrou com falha" : input.message ? "Resposta" : "Concluiu",
    summary: input.message ? firstLine(input.message)
      : input.entities.length === 1 ? "1 registro gravado" : `${input.entities.length} registros gravados`,
    status: failed ? "failed" : "done",
    ...(input.finishedAt ? { startedAt: input.finishedAt.toISOString() } : {}),
    fields,
    ...(sections.length > 0 ? { sections } : {}),
    raw: { status: input.status },
  };
}

function roundEntry(runId: string, round: FoldedUsageRound): AgentTraceEntryDto {
  const uncachedInput = Math.max(0, round.inputTokens - round.cacheReadTokens - round.cacheWriteTokens);
  const hitRate = round.inputTokens > 0 ? round.cacheReadTokens / round.inputTokens : 0;
  const ttlText = formatTtlValue({
    ttlSeconds: round.cacheTtlSeconds,
    expiresAt: round.cacheExpiresAt,
    ttlKind: round.cacheTtlKind,
  });

  const summaryParts: string[] = [];
  if (round.cacheReadTokens > 0) summaryParts.push(`${count(round.cacheReadTokens)} cache (${percent(hitRate)})`);
  if (round.cacheWriteTokens > 0) {
    summaryParts.push(`+${count(round.cacheWriteTokens)} gravado${round.cacheWrite1hTokens > 0 ? " (1h)" : ""}`);
  }
  if (uncachedInput > 0 || (round.cacheReadTokens === 0 && round.cacheWriteTokens === 0)) {
    summaryParts.push(`${count(uncachedInput)} novos`);
  }
  summaryParts.push(`${count(round.outputTokens)} saída`);
  if (round.cacheSavingsUsd !== undefined) {
    summaryParts.push(
      round.cacheSavingsUsd >= 0
        ? `economizou ${usd(round.cacheSavingsUsd)}`
        : `aquecimento ${signedUsd(round.cacheSavingsUsd)}`,
    );
  }
  if (ttlText) summaryParts.push(`expira ${ttlText}`);
  if (round.afterCompaction) summaryParts.push("após compactação");

  const fields: AgentTraceField[] = [
    { label: "Provedor", value: PROVIDER_NAMES[round.provider] ?? round.provider },
    { label: "Modelo", value: round.model },
    { label: "Entrada total", value: count(round.inputTokens) },
    { label: "Entrada sem cache", value: count(uncachedInput) },
    { label: "Cache lido", value: round.inputTokens > 0 ? `${count(round.cacheReadTokens)} (${percent(hitRate)})` : count(round.cacheReadTokens) },
    {
      label: "Cache gravado",
      value: round.cacheWrite1hTokens > 0
        ? `${count(round.cacheWriteTokens)} (${count(round.cacheWrite1hTokens)} em 1h)`
        : count(round.cacheWriteTokens),
    },
    { label: "Saída", value: count(round.outputTokens) },
  ];
  if (round.costUsd > 0) fields.push({ label: "Custo", value: usd(round.costUsd) });
  if (round.cacheReadSavingsUsd !== undefined && round.cacheReadSavingsUsd > 0) {
    fields.push({ label: "Economia (leitura)", value: usd(round.cacheReadSavingsUsd) });
  }
  if (round.cacheWritePremiumUsd !== undefined && round.cacheWritePremiumUsd > 0) {
    fields.push({ label: "Sobretaxa (escrita)", value: usd(round.cacheWritePremiumUsd) });
  }
  if (round.cacheSavingsUsd !== undefined) {
    fields.push({
      label: "Economia líquida",
      value: `${signedUsd(round.cacheSavingsUsd)}${round.cacheSavingsUsd < 0 ? " (aquecimento)" : ""}`,
    });
  }
  if (round.cacheTtlSeconds !== undefined) {
    fields.push({
      label: "Retenção (TTL)",
      value: `${formatTtlSeconds(round.cacheTtlSeconds)}${round.cacheTtlKind === "guaranteed" ? " (garantido)" : round.cacheTtlKind === "estimated" ? " (estimado)" : ""}`,
    });
  }
  if (ttlText) fields.push({ label: "Cache expira", value: ttlText });
  if (round.afterCompaction) fields.push({ label: "Após compactação", value: "Sim (o cache recomeça)" });

  return {
    id: `${runId}-round-${round.round}`,
    kind: "round",
    label: `Rodada ${round.round}`,
    source: round.model,
    summary: summaryParts.join(" · "),
    status: "done",
    startedAt: round.at.toISOString(),
    fields,
    raw: {
      round: round.round,
      provider: round.provider,
      model: round.model,
      inputTokens: round.inputTokens,
      uncachedInputTokens: uncachedInput,
      cacheReadTokens: round.cacheReadTokens,
      cacheWriteTokens: round.cacheWriteTokens,
      cacheWrite1hTokens: round.cacheWrite1hTokens,
      outputTokens: round.outputTokens,
      costUsd: round.costUsd,
      ...(round.cacheSavingsUsd !== undefined ? { cacheSavingsUsd: round.cacheSavingsUsd } : {}),
      ...(round.cacheReadSavingsUsd !== undefined ? { cacheReadSavingsUsd: round.cacheReadSavingsUsd } : {}),
      ...(round.cacheWritePremiumUsd !== undefined ? { cacheWritePremiumUsd: round.cacheWritePremiumUsd } : {}),
      ...(round.cacheTtlSeconds !== undefined ? { cacheTtlSeconds: round.cacheTtlSeconds } : {}),
      ...(round.cacheExpiresAt !== undefined ? { cacheExpiresAt: round.cacheExpiresAt } : {}),
      ...(round.cacheTtlKind !== undefined ? { cacheTtlKind: round.cacheTtlKind } : {}),
    },
  };
}

/** O contexto foi trocado por um resumo: a linha "Contexto resumido (X → Y tokens)" e os tamanhos por extenso. */
function compactionEntry(runId: string, compaction: FoldedCompaction, index: number): AgentTraceEntryDto {
  return {
    id: `${runId}-compaction-${index + 1}`,
    kind: "compaction",
    label: compactionLine(compaction.tokensBefore, compaction.tokensAfter),
    status: "done",
    startedAt: compaction.at.toISOString(),
    fields: [
      { label: "Antes", value: `${count(compaction.tokensBefore)} tokens` },
      { label: "Depois", value: `${count(compaction.tokensAfter)} tokens` },
      { label: "Gatilho", value: COMPACTION_TRIGGER_LABELS[compaction.trigger] },
    ],
    raw: { tokensBefore: compaction.tokensBefore, tokensAfter: compaction.tokensAfter, trigger: compaction.trigger },
  };
}

function totals(input: TraceInput): AgentTraceField[] {
  const fields: AgentTraceField[] = [];
  if (input.folded.routing?.data.model) fields.push({ label: "Roteador", value: input.folded.routing.data.model });
  if (input.answeredBy?.model) fields.push({ label: "Modelo", value: input.answeredBy.model });
  if (input.answeredBy) fields.push({ label: "Provedor", value: PROVIDER_NAMES[input.answeredBy.provider] ?? input.answeredBy.provider });
  if (input.folded.steps.length > 0) fields.push({ label: "Agentes", value: String(input.folded.steps.length) });
  if (input.entities.length > 0) fields.push({ label: "Registros", value: String(input.entities.length) });
  if (input.folded.usage.calls > 0) fields.push({ label: "Rodadas", value: String(input.folded.usage.calls) });
  const { inputTokens, outputTokens, costUsd } = input.usage;
  const cache = input.cache;
  if (inputTokens + outputTokens > 0) {
    fields.push({ label: "Tokens de entrada", value: count(inputTokens) });
    if (cache && (cache.cacheReadTokens > 0 || cache.cacheWriteTokens > 0)) {
      fields.push(
        { label: "Entrada sem cache", value: count(cache.uncachedInputTokens) },
        { label: "Cache lido", value: `${count(cache.cacheReadTokens)} (${percent(cache.hitRate ?? 0)})` },
      );
      if (cache.cacheWriteTokens > 0) {
        fields.push({
          label: "Cache gravado",
          value: cache.cacheWrite1hTokens > 0
            ? `${count(cache.cacheWriteTokens)} (${count(cache.cacheWrite1hTokens)} em 1h)`
            : count(cache.cacheWriteTokens),
        });
      }
      if (cache.cachedTokens > 0) {
        fields.push({ label: "Em cache (última)", value: count(cache.cachedTokens) });
      }
    }
    fields.push(
      { label: "Tokens de saída", value: count(outputTokens) },
      { label: "Tokens no total", value: count(inputTokens + outputTokens) },
    );
  }
  if (costUsd > 0) fields.push({ label: "Custo", value: usd(costUsd) });
  if (cache) {
    if (cache.readSavingsUsd !== undefined && cache.readSavingsUsd > 0) {
      fields.push({ label: "Economia (leitura)", value: usd(cache.readSavingsUsd) });
    }
    if (cache.writePremiumUsd !== undefined && cache.writePremiumUsd > 0) {
      fields.push({ label: "Sobretaxa (escrita)", value: usd(cache.writePremiumUsd) });
    }
    if (cache.savingsUsd !== undefined) {
      fields.push({
        label: "Economia líquida",
        value: `${signedUsd(cache.savingsUsd)}${cache.savingsUsd < 0 ? " (aquecimento)" : ""}`,
      });
    }
    const ttlText = formatTtlValue(cache);
    if (ttlText) fields.push({ label: "Cache expira", value: ttlText });
  }
  return fields;
}

/**
 * O rastro do turno para a aba "Processo": o pedido, o que a roteadora escolheu, o que o agente fez (passos, ferramentas,
 * rodadas e comentarios, na ordem do log) e o fecho. So le o que a execucao gravou; nada aqui chama modelo.
 */
export function buildTrace(input: TraceInput): AgentTraceDto {
  const work = [
    ...input.folded.steps.map((step) => ({ seq: step.seq, entry: stepEntry(step) })),
    ...input.tools.map((tool) => ({ seq: tool.seq, entry: toolEntry(tool) })),
    ...input.folded.usage.rounds.map((round) => ({ seq: round.seq, entry: roundEntry(input.runId, round) })),
    ...input.folded.compactions.map((compaction, index) => ({ seq: compaction.seq, entry: compactionEntry(input.runId, compaction, index) })),
    // O raciocinio vem antes do comentario da mesma mensagem (mesmo `seq`; a ordenacao e estavel).
    ...input.folded.thoughts.flatMap((thought, index): { seq: number; entry: AgentTraceEntryDto }[] => {
      const text = clip(thought.text, MAX_THOUGHT);
      if (!text) return [];
      return [{
        seq: thought.seq,
        entry: {
          id: `${input.runId}-thought-${index + 1}`, kind: "thought", label: "Pensou", status: "done",
          summary: firstLine(text), startedAt: thought.at.toISOString(),
          sections: [{ title: "Raciocínio", text }],
        },
      }];
    }),
    ...input.folded.comments.map((comment, index): { seq: number; entry: AgentTraceEntryDto } => ({
      seq: comment.seq,
      entry: {
        id: `${input.runId}-comment-${index + 1}`, kind: "message", label: "Comentou", status: "done",
        summary: firstLine(comment.text), startedAt: comment.at.toISOString(),
        sections: [{ title: "Mensagem", text: clip(comment.text) }],
      },
    })),
  ].sort((a, b) => a.seq - b.seq);
  const routing = routingEntry(input);
  const answer = answerEntry(input);
  const durationMs = duration(input.createdAt, input.finishedAt);
  return {
    route: input.route === "local" ? "local" : input.route === "model" ? "model" : "steps",
    ...(input.local ? { local: input.local } : {}),
    status: input.status === "completed" ? "done" : isFinalRequestStatus(input.status) ? "failed" : "running",
    startedAt: input.createdAt.toISOString(),
    ...(durationMs !== undefined && isFinalRequestStatus(input.status) ? { durationMs } : {}),
    fields: totals(input),
    entries: [requestEntry(input), ...(routing ? [routing] : []), ...work.map((item) => item.entry), ...(answer ? [answer] : [])],
  };
}
