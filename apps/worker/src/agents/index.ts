import type { JobHandler } from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import type { LogSink } from "@repo/runtime";
import type { WorkerContext } from "../runtime/worker-runtime";
import { createAgentJobsFeature } from "./agent-jobs/agent-jobs";

export interface AgentsContextOptions {
  store: AgentsStore;
  logger: LogSink;
  pollMs?: number;
  concurrency?: number;
  /** Os handlers dos fluxos de IA. Cada fluxo mora numa pasta propria deste contexto e entra aqui pelo `main.ts`. */
  handlers?: Readonly<Record<string, JobHandler>>;
}

/**
 * O contexto `agents`: os fluxos de IA, sobre `packages/agents` e o `agents.db`. Hoje so tem o laco que pega os jobs;
 * cada fluxo novo (uma pasta por feature) registra o handler do tipo de job dele.
 */
export function createAgentsContext(options: AgentsContextOptions): WorkerContext {
  return {
    name: "agents",
    features: [
      createAgentJobsFeature({
        store: options.store,
        handlers: options.handlers ?? {},
        logger: options.logger,
        pollMs: options.pollMs,
        concurrency: options.concurrency,
      }),
    ],
  };
}
