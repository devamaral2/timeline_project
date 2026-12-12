import type { AgentRunDto, AgentRunUpdateDto } from "@repo/contracts";
import type { AgentRunRecord, AgentRunUpdateRecord } from "./agent-runtime-client";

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
  };
}

export function toAgentRunUpdateDto(update: AgentRunUpdateRecord): AgentRunUpdateDto {
  return { seq: update.seq, type: update.type, at: update.at.toISOString(), data: update.data };
}
