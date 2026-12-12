import type { AgentRunDto, AgentRunMeta, AgentRunUpdateDto } from "@repo/contracts";
import { agentRunMetaSchema } from "@repo/contracts/schemas";
import type { AgentRunRecord, AgentRunUpdateRecord } from "./agent-runtime-client";

const META_FIELDS = agentRunMetaSchema.shape;
const META_KEYS = Object.keys(META_FIELDS) as (keyof AgentRunMeta)[];

/** Dos metadados do banco, que sao livres, so as chaves que o contrato conhece e com o tipo certo; o resto fica de fora. */
function toAgentRunMeta(stored: Record<string, unknown>): AgentRunMeta {
  const meta: Record<string, unknown> = {};
  for (const key of META_KEYS) {
    const parsed = META_FIELDS[key].safeParse(stored[key]);
    if (parsed.success && parsed.data !== undefined) meta[key] = parsed.data;
  }
  return meta as AgentRunMeta;
}

export function toAgentRunDto(run: AgentRunRecord): AgentRunDto {
  return {
    id: run.id,
    kind: run.kind,
    status: run.status,
    prompt: run.prompt,
    projectId: run.projectId,
    result: run.result,
    error: run.error,
    createdAt: run.createdAt.toISOString(),
    startedAt: run.startedAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
    phase: run.phase,
    conversationId: run.conversationId,
    threadId: run.threadId,
    meta: toAgentRunMeta(run.meta),
  };
}

export function toAgentRunUpdateDto(update: AgentRunUpdateRecord): AgentRunUpdateDto {
  return { seq: update.seq, type: update.type, at: update.at.toISOString(), data: update.data };
}
