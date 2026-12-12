import {
  LeaseLostError,
  RunCancelledError,
  WorkerShutdownError,
} from "@repo/agents";
import type { AgentsStore, JobFence } from "@repo/agents/store";
import { agentRunUpdateDataSchemas, type AgentRunUpdateData } from "@repo/contracts/agent-runs";
import { type StepInit, TURN_UPDATE_TYPES, type TouchedEntity, type TouchedRecorder, type TurnStep, type TurnUpdates, type TurnUpdateType } from "./destination";

export interface TurnUpdatesOptions {
  store: AgentsStore;
  runId: string;
  /** A posse do job que roda o turno: toda escrita a confere. */
  fence: JobFence;
  signal: AbortSignal;
}

const PAGE = 500;

const entityKey = (entity: Pick<TouchedEntity, "kind" | "id" | "operation">) => `${entity.kind}:${entity.id}:${entity.operation}`;

/** O escritor de atualizacoes do turno (ver `TurnUpdates`); tambem e a porta `TouchedRecorder` da capability de dominio. */
export function createTurnUpdates(options: TurnUpdatesOptions): TurnUpdates & TouchedRecorder {
  const { store, runId, fence, signal } = options;

  async function write<T extends TurnUpdateType>(type: T, data: AgentRunUpdateData<T>): Promise<void> {
    if (!(TURN_UPDATE_TYPES as readonly string[]).includes(type)) {
      throw new Error(`The update "${type}" is written by the agent runtime, not by a chat-turn destination`);
    }
    const parsed = agentRunUpdateDataSchemas[type].safeParse(data);
    if (!parsed.success) throw new Error(`Invalid "${type}" update: ${parsed.error.message}`);
    await store.log.append(runId, [{ type, payload: parsed.data }], fence);
  }

  async function startStep(init: StepInit): Promise<TurnStep> {
    await write("step.started", { ...init, status: "running" });
    let closed = false;
    return {
      id: init.id,
      async finish(status, extra = {}) {
        if (closed) return;
        closed = true;
        await write("step.finished", { ...init, status, ...extra });
      },
    };
  }

  const lostTheRun = (error: unknown) =>
    error instanceof LeaseLostError || error instanceof WorkerShutdownError || signal.reason instanceof LeaseLostError || signal.reason instanceof WorkerShutdownError;
  const cancelled = (error: unknown) => error instanceof RunCancelledError || (signal.aborted && signal.reason instanceof RunCancelledError);

  async function withStep<T>(init: StepInit, fn: (step: TurnStep) => Promise<T>): Promise<T> {
    const step = await startStep(init);
    try {
      const value = await fn(step);
      await step.finish("completed");
      return value;
    } catch (error) {
      // Sem o job (lease perdido, worker desligando) nada mais se grava; fora isso o passo fecha e o erro original sobe.
      if (!lostTheRun(error)) await step.finish(cancelled(error) ? "cancelled" : "failed").catch(() => undefined);
      throw error;
    }
  }

  // As entidades ja registradas na execucao, lidas do log uma vez: uma nova tentativa (nova montagem) parte do que ficou.
  let seen: Promise<Set<string>> | undefined;
  let chain: Promise<unknown> = Promise.resolve();

  async function loadSeen(): Promise<Set<string>> {
    const keys = new Set<string>();
    for (let afterSeq = 0; ; ) {
      const page = await store.log.read(runId, { afterSeq, limit: PAGE });
      for (const entry of page) {
        if (entry.type === "entity.touched") keys.add(entityKey(entry.payload as TouchedEntity));
      }
      if (page.length < PAGE) return keys;
      afterSeq = page[page.length - 1]?.seq ?? afterSeq;
    }
  }

  function touched(entity: TouchedEntity): Promise<boolean> {
    const run = chain.then(async () => {
      seen ??= loadSeen().catch((error: unknown) => {
        seen = undefined;
        throw error;
      });
      const keys = await seen;
      const key = entityKey(entity);
      if (keys.has(key)) return false;
      await write("entity.touched", entity);
      keys.add(key);
      return true;
    });
    chain = run.catch(() => undefined);
    return run;
  }

  return {
    write,
    startStep,
    withStep,
    touched,
    async recordTouched(input) {
      if (input.runId !== runId) throw new Error(`recordTouched for the run ${input.runId} on the turn of ${runId}`);
      // O esquema de `entity.touched` confere o que a porta deixa solto (o `artifactType` e um texto la): invalido, a escrita recusa.
      for (const entity of input.entities) await touched(entity as TouchedEntity);
    },
  };
}
