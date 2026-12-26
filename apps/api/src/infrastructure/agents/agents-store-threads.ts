import type { AgentsStore, AgentThread, ThreadSummary } from "@repo/agents/store";
import type { AgentRunRecord } from "../../api-core/agent-runs/agent-runtime-client";
import type { ThreadListQuery, ThreadRecord, ThreadStore } from "../../api-core/threads/thread-store";
import { localOf } from "../../api-core/local-chat/local-responder";
import { toAgentRunRecord } from "./agents-store.runtime-client";

function toRecord({ thread, schedule, lastRun, runCount, lastActivityAt }: ThreadSummary): ThreadRecord {
  const local = thread.kind === "local" && lastRun ? localOf(lastRun) : undefined;
  return {
    ...(local ? { local } : {}),
    id: thread.id,
    userId: thread.userId,
    kind: thread.kind,
    title: thread.title,
    projectId: thread.projectId,
    situation: thread.situation,
    schedule: schedule ? { agentName: schedule.agentName, instruction: schedule.instruction, rule: schedule.schedule, nextRunAt: schedule.nextRunAt, awaitingActivation: schedule.awaitingActivation } : null,
    lastRun: lastRun
      ? { id: lastRun.id, kind: lastRun.kind, status: lastRun.status, phase: lastRun.phase, createdAt: lastRun.createdAt, finishedAt: lastRun.finishedAt }
      : null,
    runCount,
    createdAt: thread.createdAt,
    lastActivityAt,
  };
}

/** O `ThreadStore` sobre o `agents.db`. */
export class AgentsStoreThreads implements ThreadStore {
  constructor(private readonly store: AgentsStore) {}

  async list(userId: string, query: ThreadListQuery) {
    const page = await this.store.threads.list(userId, query);
    return { items: page.items.map(toRecord), nextCursor: page.nextCursor };
  }

  async get(userId: string, id: string): Promise<ThreadRecord | undefined> {
    const summary = await this.store.threads.summary(id, userId);
    return summary ? toRecord(summary) : undefined;
  }

  async runs(userId: string, id: string, limit: number): Promise<AgentRunRecord[]> {
    const recent = await this.store.runs.list(userId, { threadId: id, order: "desc", limit });
    return recent.reverse().map(toAgentRunRecord);
  }

  async setSituation(userId: string, id: string, situation: AgentThread["situation"]): Promise<ThreadRecord | "scheduled" | undefined> {
    const changed = await this.store.threads.setSituationUnlessScheduled(id, situation, userId);
    if (changed === "scheduled") return changed;
    if (!changed) return undefined;
    return this.get(userId, id);
  }

  async assignProject(userId: string, id: string, projectId: string): Promise<void> {
    await this.store.threads.assignProject(id, projectId, userId);
  }
}
