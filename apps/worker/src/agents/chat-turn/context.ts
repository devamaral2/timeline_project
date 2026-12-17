import {
  completeStructured,
  DEFAULT_EFFORT,
  type JobContext,
  LeaseLostError,
  type ModelChoice,
  type ModelSelection,
  ModelUnavailableError,
  resolveBuiltinModel,
  type ResolvedModel,
  RunCancelledError,
  RunFailedError,
  runAgent,
} from "@repo/agents";
import { type AgentWorkspace, artifactModelOf } from "@repo/domain";
import type { SqliteDatabase } from "@repo/sqlite";
import { SqliteProjectQuery } from "@repo/domain/persistence";
import { createSchedulingCapability } from "../scheduling-capability/scheduling-capability";
import { createDomainCapability } from "../domain-capability/domain-capability";
import {
  type ChatTurnPayload,
  type HistoryEntry,
  HISTORY_TURNS,
  type ProviderTurns,
  type TurnContext,
  type TurnModel,
} from "./destination";
import { NO_MODEL_CONFIGURED } from "../structured-completion/structured-completion";
import { type AgentServiceConfig, runRemoteAgent } from "../agent-service/remote-agent-runner";
import { askedQuestion, recordAskedQuestion } from "./ask-user/ask-user";
import { createTurnUpdates } from "./updates";

export interface TurnContextInput {
  /** O job que o worker pegou: a execucao, a posse dele (fence) e o signal. */
  job: JobContext;
  /** O payload do turno, ja validado. */
  turn: ChatTurnPayload;
  workspace: AgentWorkspace;
  /** O `app.db`. */
  appDatabase: SqliteDatabase;
  providers: ProviderTurns;
  /** O modelo do ambiente (`AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`), usado quando o turno nao traz escolha. */
  fallback?: ModelSelection;
  /** Como o modelo sai do catalogo do pi; nos testes, o provedor roteirizado. */
  resolveModel?: (selection: ModelSelection) => Promise<ResolvedModel>;
  /** O servico do agente (`AGENT_SERVICE_URL`). Sem ele, `ctx.runRemoteAgent` nao existe e o agente roda no worker. */
  agentService?: AgentServiceConfig;
}

/** Quantas execucoes da conversa se olham para achar as `HISTORY_TURNS` trocas que terminaram. */
const HISTORY_LOOKBACK = 200;

function textField(value: unknown): string | undefined {
  const text = (value as { text?: unknown } | null | undefined)?.text;
  return typeof text === "string" && text !== "" ? text : undefined;
}

function createTurnModel(input: TurnContextInput): TurnModel {
  const resolveModel =
    input.resolveModel ?? ((selection: ModelSelection) => resolveBuiltinModel(selection, { unlistedOpenRouter: true }));
  const requested: ModelChoice | undefined = input.turn.model;
  const fallback: ModelChoice | undefined = input.fallback ? { ...input.fallback, effort: DEFAULT_EFFORT } : undefined;
  const choice = requested ?? fallback;
  return {
    requested,
    fallback,
    choice,
    async resolve(wanted = choice) {
      if (!wanted) throw new RunFailedError(NO_MODEL_CONFIGURED, false);
      try {
        const resolved = await resolveModel({ provider: wanted.provider, model: wanted.model });
        return { ...resolved, effort: wanted.effort };
      } catch (error) {
        if (error instanceof ModelUnavailableError) throw new RunFailedError(error.message, false);
        throw error;
      }
    },
  };
}

/** O contexto de um turno (ver `TurnContext`): tudo o que um destino precisa, com a posse do job guardada aqui dentro. */
export function createTurnContext(input: TurnContextInput): TurnContext {
  const { store, run, fence, signal } = input.job;
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal });
  const model = createTurnModel(input);
  const projects = new SqliteProjectQuery(input.appDatabase);

  return {
    run,
    turn: input.turn,
    store,
    signal,
    updates,
    model,
    providers: input.providers,
    domain: {
      workspace: input.workspace,
      database: input.appDatabase,
      capability(options = {}) {
        const marked = options.model ?? (model.choice ? artifactModelOf(model.choice.provider, model.choice.model) : undefined);
        return createDomainCapability({
          workspace: input.workspace,
          userId: run.userId,
          runId: run.id,
          projectId: run.projectId ?? undefined,
          model: marked,
          updates,
        });
      },
    },
    scheduling: {
      capability: () =>
        createSchedulingCapability({
          store,
          userId: run.userId,
          runId: run.id,
          fence,
          projectId: run.projectId ?? undefined,
          projectExists: async (userId, projectId) => (await projects.find(userId, projectId)) !== undefined,
        }),
    },
    async history() {
      if (!run.conversationId) return [];
      const runs = await store.runs.list(run.userId, { conversationId: run.conversationId, kind: run.kind, order: "desc", limit: HISTORY_LOOKBACK });
      const entries: HistoryEntry[][] = [];
      for (const earlier of runs) {
        if (entries.length === HISTORY_TURNS) break;
        if (earlier.id >= run.id || earlier.status !== "succeeded") continue;
        const question = textField(earlier.payload);
        const answer = textField(earlier.result);
        if (question && answer) entries.push([{ role: "user", text: question }, { role: "assistant", text: answer }]);
      }
      return entries.reverse().flat();
    },
    async setPhase(phase) {
      await store.runs.setPhase(run.id, phase);
    },
    async confirmLease() {
      const heartbeat = await store.jobs.heartbeat(fence);
      if (!heartbeat.held) throw new LeaseLostError(fence.jobId);
      if (heartbeat.cancelRequested) throw new RunCancelledError();
    },
    // A pergunta do `ask_user` e a ultima fala do agente no log (ADR 0046), qualquer que seja o destino que montou o agente.
    runAgent: (setup) => runAgent({ ...setup, store, runId: run.id, fence, signal, finalAnswer: () => askedQuestion(store, run) }),
    runRemoteAgent: input.agentService
      ? (setup) =>
          runRemoteAgent(input.agentService as AgentServiceConfig, {
            ...setup,
            store,
            runId: run.id,
            userId: run.userId,
            projectId: run.projectId,
            fence,
            signal,
            // A pergunta do `ask_user` e a ultima fala do agente no log (ADR 0046), onde quer que o laco rode.
            onAwaitingUser: (question, toolCallId) => recordAskedQuestion(store, run, question, toolCallId),
            finalAnswer: () => askedQuestion(store, run),
          })
      : undefined,
    completeStructured: (options) => completeStructured({ ...options, signal: options.signal ?? signal, run: { store, runId: run.id, fence } }),
  };
}
