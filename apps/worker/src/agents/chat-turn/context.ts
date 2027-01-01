import {
  completeStructured,
  historyForWindow,
  type HistorySettings,
  isMachineProvider,
  type JobContext,
  LeaseLostError,
  type ModelChoice,
  type ModelDecision,
  modelDecisionError,
  resolveHistorySettings,
  RunCancelledError,
  RunFailedError,
  runAgent,
} from "@repo/agents";
import { type AgentRun, type AgentsStore, runOriginPort } from "@repo/agents/store";
import { type AgentWorkspace, type ArtifactModel, artifactModelOf, type ExternalWriteRequestStore } from "@repo/domain";
import type { ChoiceCompletion, SchemaCompletion } from "@repo/routing";
import type { SqliteDatabase } from "@repo/sqlite";
import { SqliteProjectQuery, SqliteVaultKeyStore, SqliteWriteRequestStore } from "@repo/domain/persistence";
import { LOCAL_MODEL_CONTEXT_TOKENS } from "@repo/contracts";
import { Logger } from "@repo/runtime";
import { sanitizeEntries } from "@repo/sanitizer";
import { approvalSentence } from "../external-writes/approval";
import { createSchedulingCapability } from "../scheduling-capability/scheduling-capability";
import { createCustomArtifactCapability } from "../custom-artifact-capability/custom-artifact-capability";
import { createDomainCapability } from "../domain-capability/domain-capability";
import type { ChatTurnPayload, ProviderTurns, TurnContext, TurnModel } from "./destination";
import type { FreeRun } from "../free-usage/free-run";
import { agentModelFailure, namingAgent } from "../model-choice/agent-model";
import { checkerModel } from "../model-choice/checker";
import { createHelper } from "../model-choice/helper";
import type { PersonModels } from "../model-choice/person-models";
import { readRouterCredential, schemaWithRouter } from "../model-choice/router-model";
import { defaultGeneralAgentEnvironment, type GeneralAgentEnvironment } from "../general-agent/environment";
import { ASK_USER_META_KEY, askedQuestion } from "./ask-user/ask-user";
import { loadHistory } from "./history";
import { createTurnUpdates } from "./updates";
import { contentRecorder, createContentCheck, createInjectionTripwire } from "../injection-guard/guard";
import { createFreeSchemaModel } from "../free-model/free-model";
import { createRunKeys, maskCapability, ModelNoCreditError, type RunKeys, VaultKeyRefusedError, withRunKeys } from "../run-keys/run-keys";

/** A resposta quando o modelo gravou o que se pediu e parou sem escrever nada. */
const SAVED_WITHOUT_WORDS = "Pronto, está gravado.";

export interface TurnContextInput {
  /** O job que o worker pegou: a execucao, a posse dele (fence) e o signal. */
  job: JobContext;
  /** O payload do turno, ja validado. */
  turn: ChatTurnPayload;
  workspace: AgentWorkspace;
  /** O `app.db`. */
  appDatabase: SqliteDatabase;
  providers: ProviderTurns;
  /** A porta das chaves desta execucao; quem a abre tambem a fecha (`usingRunKeys`). Sem valor, uma sem o chaveiro do vault. */
  keys?: RunKeys;
  /** A decisao do modelo desta execucao, tomada antes do turno (`PersonModels.decide`). */
  decision: ModelDecision;
  /** Quem chama o modelo com a chave da pessoa. */
  models: PersonModels;
  /** O pedido gratis (spec #436): o modelo sai dele, com a chave do app, e o teto de passos para o laco. */
  free?: FreeRun | undefined;
  /** Papeis, skills, MCPs externos e MCP do app do agente geral (lidos na partida do worker); sem ele, so os papeis e as skills. */
  generalAgent?: GeneralAgentEnvironment;
  /**
   * O orcamento do historico da conversa (`historyBudgetTokens`) e o gatilho do resumo (`summaryTriggerTokens`); o que faltar
   * fica no padrao. E o parametro por onde o catalogo de papeis (#393) liga valores proprios a cada papel.
   */
  history?: Partial<HistorySettings>;
  /**
   * O modelo barato na nuvem que confere o conteudo de fora (spec #432). Sem valor, a porta sem chave: o conteudo de fora fica
   * retido. Nada desliga a conferencia.
   */
  freeModel?: ChoiceCompletion;
  /** O mesmo modelo na forma do esquema (caminho rapido do banco). Sem valor, a porta sem chave: o pedido segue o agente. */
  freeSchema?: SchemaCompletion;
}

function createTurnModel(input: TurnContextInput, keys: RunKeys): TurnModel & { naming(error: unknown): unknown } {
  const { models } = input;
  const { store, run } = input.job;
  // Os tres mudam quando o turno passa ao modelo do agente que responde (`follow`).
  let { decision, free } = input;
  let followed: { name: string; provider: string } | undefined;
  const chosen = (): ModelChoice | undefined => ("choice" in decision ? decision.choice : undefined);
  return {
    // A chave recusada ou sem credito no meio de uma chamada: quando e a do modelo do agente, o erro diz o nome dele.
    naming(error) {
      return followed && (error instanceof VaultKeyRefusedError || error instanceof ModelNoCreditError) && error.service === followed.provider ? namingAgent(error, followed.name) : error;
    },
    requested: input.turn.model,
    get choice() {
      return chosen();
    },
    async follow(agent) {
      const wanted = agent?.model;
      if (!wanted) return;
      // O Claude (local) roda fora do pi: as chamadas do pi deste turno (titulo, resumo) ficam no padrao da pessoa.
      const local = wanted.provider === "claude_code";
      const next = local ? await models.decide(run.userId, undefined) : await models.decide(run.userId, undefined, wanted);
      // Antes de uma falha tambem: quem escolheu um modelo para o agente nao gasta vaga com ele.
      await store.usage.answeredWithOwnKey(run.id, wanted);
      if (!local) {
        const failure = agentModelFailure(agent.name, next);
        if (failure) throw failure;
        followed = { name: agent.name, provider: wanted.provider };
      }
      decision = next;
      free = undefined;
    },
    async resolve(wanted = chosen(), options) {
      const failure = modelDecisionError(decision);
      if (failure || !wanted) throw new RunFailedError(failure ?? "There is no model for this turn", false);
      if (free) {
        // A chave do app so atende o modelo gratis: nunca outro, nem o da pessoa com a chave do app.
        if (wanted.provider !== chosen()?.provider || wanted.model !== free.model) throw new RunFailedError("The free request has no other model", false);
        return { ...(await free.resolve(options)), effort: wanted.effort };
      }
      try {
        const resolved = await models.resolve({ provider: wanted.provider, model: wanted.model }, keys);
        return { ...resolved, effort: wanted.effort };
      } catch (error) {
        // A chave apagada ou o modelo aposentado entre a decisao e a chamada.
        throw followed ? namingAgent(error, followed.name) : error;
      }
    },
  };
}

/**
 * Com que o turno acaba quando o agente esta esperando a pessoa: a pergunta do `ask_user` (ADR 0046) ou, sem ela, a frase dos
 * pedidos de aprovacao da execucao (ADR 0095), que so nascem numa conversa.
 */
export async function waitingSpeech(
  store: Pick<AgentsStore, "runs">,
  run: Pick<AgentRun, "id" | "userId" | "conversationId">,
  writes: Pick<ExternalWriteRequestStore, "list">,
): Promise<string | undefined> {
  const question = await askedQuestion(store, run);
  if (question !== undefined || !run.conversationId) return question;
  return approvalSentence(await writes.list(run.userId, { runId: run.id }));
}

/** O contexto de um turno (ver `TurnContext`): tudo o que um destino precisa, com a posse do job guardada aqui dentro. */
export function createTurnContext(input: TurnContextInput): TurnContext {
  const { store, run, fence, signal } = input.job;
  const keys = input.keys ?? createRunKeys({ store: new SqliteVaultKeyStore(input.appDatabase), logger: new Logger("ChatTurn") })(run);
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal, mask: keys.mask });
  const model = createTurnModel(input, keys);
  const projects = new SqliteProjectQuery(input.appDatabase);
  const historySettings = resolveHistorySettings(input.history);
  // O primeiro sim da conferencia aborta este sinal com o motivo, e o `runAgent` sobe o motivo como o erro da execucao.
  const tripwire = createInjectionTripwire(createContentCheck({ model: checkerModel(input, run.userId, keys) }), {
    runId: run.id,
    record: contentRecorder({ store, runId: run.id, fence, mask: keys.mask }),
  });
  const helper = createHelper({ models: input.models, userId: run.userId, keys });
  // O sinal do laco: tambem a primeira recusa de uma chave da pessoa o aborta, com o motivo.
  // O pedido gratis tambem para no teto de passos, e o Subagente sem modelo que de para usar, ao delegar.
  const agentSignal = AbortSignal.any([signal, tripwire.signal, keys.signal, helper.signal, ...(input.free ? [input.free.signal] : [])]);
  const routerCredential = () => readRouterCredential({ userId: run.userId, appDatabase: input.appDatabase, keys });

  const writerOf = (writer?: ArtifactModel) => ({
    workspace: input.workspace,
    userId: run.userId,
    runId: run.id,
    projectId: run.projectId ?? undefined,
    model: writer ?? (model.choice ? artifactModelOf(model.choice.provider, model.choice.model) : undefined),
    updates,
    origins: runOriginPort(store.runs, run.id, run.userId),
  });
  const writeRequests = new SqliteWriteRequestStore(input.appDatabase);
  const ctx: TurnContext = {
    run,
    turn: input.turn,
    store,
    signal,
    updates,
    generalAgent: input.generalAgent ?? defaultGeneralAgentEnvironment(),
    keys,
    model,
    helper,
    routerCredential,
    freeSchema: schemaWithRouter(input.freeSchema ?? createFreeSchemaModel(), routerCredential),
    providers: input.providers,
    domain: {
      workspace: input.workspace,
      database: input.appDatabase,
      capability: (options) => createDomainCapability(writerOf(options?.model)),
      customArtifacts: (options) => createCustomArtifactCapability(writerOf(options?.model)),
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
    history: () =>
      // O contexto de um modelo do computador da pessoa e pequeno: o orcamento padrao sozinho o encheria (ADR 0107).
      loadHistory(ctx, model.choice && isMachineProvider(model.choice.provider) ? historyForWindow(historySettings, LOCAL_MODEL_CONTEXT_TOKENS) : historySettings),
    async setPhase(phase) {
      await store.runs.setPhase(run.id, phase);
    },
    async ask(question) {
      await store.runs.setMeta(run.id, { [ASK_USER_META_KEY]: { question: question.text, options: question.options } }, { userId: run.userId });
      // A fala vai ao log como a de um agente: e de la que a conversa e a leitura tiram a resposta do turno.
      const spoken = (await store.log.read(run.id)).some((entry) => entry.type === "message");
      if (spoken) return;
      const message = { role: "assistant", content: [{ type: "text", text: question.text }], stopReason: "stop", timestamp: Date.now() };
      await store.log.append(run.id, sanitizeEntries([{ type: "message", payload: { message } }]), fence);
    },
    async confirmLease() {
      const heartbeat = await store.jobs.heartbeat(fence);
      if (!heartbeat.held) throw new LeaseLostError(fence.jobId);
      if (heartbeat.cancelRequested) throw new RunCancelledError();
    },
    // A pergunta do `ask_user`, ou a frase dos pedidos de aprovacao, e a ultima fala do agente no log (ADR 0046), qualquer que
    // seja o destino que montou o agente.
    runAgent: (setup, options) =>
      runAgent({
        ...withRunKeys(setup, keys),
        store,
        runId: run.id,
        fence,
        signal: options?.signal ? AbortSignal.any([agentSignal, options.signal]) : agentSignal,
        finalAnswer: () => waitingSpeech(store, run, writeRequests),
        // O que foi gravado aparece nos cartoes da resposta; sem esta frase, um trabalho feito acabaria como falha.
        emptyAnswer: async () => ((await store.log.read(run.id)).some((entry) => entry.type === "entity.touched") ? SAVED_WITHOUT_WORDS : undefined),
      }).catch((error: unknown) => {
        throw model.naming(error);
      }),
    // A mascara vem por dentro da conferencia: o que vai ao modelo que confere ja nao tem a chave.
    guardInternet: (capability, source, only) => tripwire.guard(maskCapability(capability, keys.mask), source, only),
    screenContent: (text, origin) => tripwire.screen(keys.mask.text(text), origin, signal),
    completeStructured: (options) => completeStructured({ ...options, signal: options.signal ?? signal, run: { store, runId: run.id, fence } }),
  };
  return ctx;
}
