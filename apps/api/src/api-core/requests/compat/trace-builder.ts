import type {
  AgentTraceDto, AgentTraceEntryDto, AgentTraceField, AgentTraceSection, AgentTraceStatus, ModelProvider, RequestEntityDto,
  RequestRoute, RequestStatus,
} from "@repo/contracts";
import type { FoldedUpdates } from "./update-fold";
import { isFinalRequestStatus, isOpenRequestStatus } from "./status-map";
import { PROVIDER_NAMES, ROUTE_LABELS, ROUTING_SOURCE_LABELS, toolLabel } from "./texts";

const MAX_TEXT = 4_000;
const MAX_SUMMARY = 160;
const RESULT_PREVIEW_ROWS = 10;

const clip = (text: string, max = MAX_TEXT): string => (text.length > max ? `${text.slice(0, max)}…` : text);
const firstLine = (text: string): string => clip(text.trim().split("\n", 1)[0] ?? "", MAX_SUMMARY);
const percent = (value: number): string => `${Math.round(value * 100)}%`;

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
  /** Tokens e custo, de quem os tiver (o log, ou o que o desktop relatou). */
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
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
  const fields: AgentTraceField[] = [];
  if (data.model) fields.push({ label: "Modelo", value: data.model });
  fields.push({ label: "Latência", value: formatDuration(data.latencyMs) });
  fields.push({ label: "Destino", value: ROUTE_LABELS[data.destination] ?? data.destination });
  fields.push({ label: "Origem", value: ROUTING_SOURCE_LABELS[data.source] ?? data.source });
  if (data.reason) fields.push({ label: "Motivo", value: data.reason });
  const answers = Object.entries(data.answers).map(
    ([name, answer]) => `${name}: ${answer.choice} · confiança ${percent(answer.confidence)} · probabilidade ${percent(answer.probability)}`,
  );
  return {
    ...base, status: "done",
    ...(data.model ? { source: data.model } : {}),
    summary: `Destino: ${ROUTE_LABELS[data.destination] ?? data.destination}`,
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

function totals(input: TraceInput): AgentTraceField[] {
  const fields: AgentTraceField[] = [];
  if (input.folded.routing?.data.model) fields.push({ label: "Roteador", value: input.folded.routing.data.model });
  if (input.answeredBy?.model) fields.push({ label: "Modelo", value: input.answeredBy.model });
  if (input.answeredBy) fields.push({ label: "Provedor", value: PROVIDER_NAMES[input.answeredBy.provider] });
  if (input.folded.steps.length > 0) fields.push({ label: "Agentes", value: String(input.folded.steps.length) });
  if (input.entities.length > 0) fields.push({ label: "Registros", value: String(input.entities.length) });
  const { inputTokens, outputTokens, costUsd } = input.usage;
  if (inputTokens + outputTokens > 0) {
    const count = (value: number) => value.toLocaleString("pt-BR");
    fields.push(
      { label: "Tokens de entrada", value: count(inputTokens) },
      { label: "Tokens de saída", value: count(outputTokens) },
      { label: "Tokens no total", value: count(inputTokens + outputTokens) },
    );
  }
  if (costUsd > 0) fields.push({ label: "Custo", value: `US$ ${costUsd.toFixed(4).replace(".", ",")}` });
  return fields;
}

/**
 * O rastro do turno para a aba "Processo": o pedido, o que a roteadora escolheu, o que o agente fez (passos, ferramentas e
 * comentarios, na ordem do log) e o fecho. So le o que a execucao gravou; nada aqui chama modelo.
 */
export function buildTrace(input: TraceInput): AgentTraceDto {
  const work = [
    ...input.folded.steps.map((step) => ({ seq: step.seq, entry: stepEntry(step) })),
    ...input.tools.map((tool) => ({ seq: tool.seq, entry: toolEntry(tool) })),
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
    status: input.status === "completed" ? "done" : isFinalRequestStatus(input.status) ? "failed" : "running",
    startedAt: input.createdAt.toISOString(),
    ...(durationMs !== undefined && isFinalRequestStatus(input.status) ? { durationMs } : {}),
    fields: totals(input),
    entries: [requestEntry(input), ...(routing ? [routing] : []), ...work.map((item) => item.entry), ...(answer ? [answer] : [])],
  };
}
