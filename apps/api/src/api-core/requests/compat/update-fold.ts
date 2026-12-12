import type { AgentRunUpdateData, AgentRunUpdateType, ArtifactType, ModelEffort, ModelProvider, RequestQueryResult, RequestStatus } from "@repo/contracts";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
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

export interface FoldedUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  calls: number;
  /** O provedor e o modelo da ultima chamada. */
  last?: { provider: ModelProvider; model: string };
}

export interface FoldedUpdates {
  steps: FoldedStep[];
  tools: FoldedTool[];
  comments: FoldedComment[];
  touched: FoldedTouch[];
  routing?: FoldedRouting;
  usage: FoldedUsage;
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
    steps: [], tools: [], comments: [], touched: [],
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, calls: 0 },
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
        if (!data || data.role !== "assistant") break;
        streamed = "";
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
        folded.usage.inputTokens += data.inputTokens;
        folded.usage.outputTokens += data.outputTokens;
        folded.usage.costUsd += data.costUsd;
        folded.usage.calls += 1;
        folded.usage.last = { provider: data.provider, model: data.model };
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
