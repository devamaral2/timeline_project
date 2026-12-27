import { awaitingUser, decideModel, DEFAULT_EFFORT, FREE_PROVIDER, type HistorySettings, type JobHandler, type ModelChoice, type ModelDecision, modelDecisionError, RunFailedError } from "@repo/agents";
import { DEFAULT_TURN_KIND } from "@repo/agents/store";
import { parseAgentRunPayload } from "@repo/contracts/agent-runs";
import type { AgentWorkspace } from "@repo/domain";
import type { ChoiceCompletion, SchemaCompletion } from "@repo/routing";
import { SqliteVaultKeyStore, SqliteWriteRequestStore } from "@repo/domain/persistence";
import { Logger } from "@repo/runtime";
import type { SqliteDatabase } from "@repo/sqlite";
import { createFreeModel } from "../free-model/free-model";
import { type FreeRun, type FreeUsageOptions, openFreeRun } from "../free-usage/free-run";
import type { GeneralAgentEnvironment } from "../general-agent/environment";
import { createPersonModels, hasUsableProviderKey, modelStateSources, type PersonModels } from "../model-choice/person-models";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";
import { createRunKeys, type OpenRunKeys, usingRunKeys } from "../run-keys/run-keys";
import { refusedCommand } from "./agent-commands";
import { parseCompactCommand } from "./commands";
import { createTurnContext, waitingSpeech } from "./context";
import type { ChatTurnPayload, Destination, ProviderTurn } from "./destination";
import { touchesGmail } from "./gmail";
import { compactConversation } from "./history";
import { createDestinationRegistry, createProviderRegistry } from "./registry";
import { createResolveDestination, recordedDecision, type ResolveDestination } from "./route";
import { DEFAULT_DESTINATIONS, DEFAULT_PROVIDER_TURNS } from "./wiring";

/** O tipo de execucao e de job do turno de conversa: e por ele que o worker acha este handler. */
export const CHAT_TURN_KIND = DEFAULT_TURN_KIND;

export interface ChatTurnHandlerOptions {
  workspace: AgentWorkspace;
  /** O `app.db`. */
  appDatabase: SqliteDatabase;
  /**
   * O modelo de cada turno (spec #434): o padrao da pessoa, o catalogo publicado e a chave dela. O padrao e o da producao,
   * sobre o `app.db` e o `agents.db` do job.
   */
  models?: PersonModels;
  /** O ambiente do agente geral com papeis (ADR 0051): papeis, skills, MCPs externos, MCP do app e segredo dos tokens por execucao. */
  generalAgent?: GeneralAgentEnvironment;
  /** Os destinos registrados; o padrao e `DEFAULT_DESTINATIONS` (um arquivo por fatia, em `destinations/`). */
  destinations?: readonly Destination[];
  /** Os turnos de provedor; o padrao e `DEFAULT_PROVIDER_TURNS` (`providers/`). */
  providers?: readonly ProviderTurn[];
  /** Quem escolhe o destino; o padrao e a roteadora sobre `freeModel` (`createResolveDestination`). */
  resolveDestination?: ResolveDestination;
  /**
   * O orcamento do historico da conversa e o gatilho do resumo (`historyBudgetTokens`, `summaryTriggerTokens`; o que faltar fica
   * no padrao). Parametro para o catalogo de papeis (#393) ligar valores proprios a cada papel.
   */
  history?: Partial<HistorySettings>;
  /**
   * O modelo barato na nuvem (`free-model/`): a roteadora e a conferencia do conteudo de fora. Sem valor, o pedido vai ao
   * agente geral e o conteudo de fora fica retido.
   */
  freeModel?: ChoiceCompletion;
  /** O mesmo modelo na forma do esquema: o caminho rapido do banco. Sem valor, o pedido segue o agente do destino. */
  freeSchema?: SchemaCompletion;
  /** A porta das chaves da pessoa (`run-keys/`). Sem valor, a do `app.db` sem o chaveiro: quem tem chave salva nao a usa. */
  openKeys?: OpenRunKeys;
  /** O uso gratis (spec #436): a chave do app, para as execucoes que a API registrou como gratis. */
  freeUsage?: FreeUsageOptions;
}

/** A decisao de um pedido registrado como gratis: a mesma `decideModel`, com o uso gratis como a escolha. */
function freeTurnDecision(free: FreeRun, wanted: ModelChoice | undefined): ModelDecision {
  const conversation = { provider: FREE_PROVIDER, model: free.model, effort: wanted?.effort ?? DEFAULT_EFFORT };
  return decideModel({ conversation, free: { model: free.model }, connected: [], catalog: [] });
}

/**
 * O handler do `chat-turn`: valida o payload, monta o `TurnContext`, escolhe o destino e o roda. O que o destino devolve
 * (`TurnOutcome`) fica em `agent_runs.result`. Payload invalido, destino que nao existe e resposta sem texto falham a
 * execucao sem nova tentativa; qualquer outro erro do destino segue a regra do worker (nova tentativa, `RunFailedError`
 * decide).
 */
export function createChatTurnHandler(options: ChatTurnHandlerOptions): JobHandler {
  const destinations = createDestinationRegistry(options.destinations ?? DEFAULT_DESTINATIONS);
  const providers = createProviderRegistry(options.providers ?? DEFAULT_PROVIDER_TURNS);
  const freeModel = options.freeModel ?? createFreeModel();
  const resolveDestination = options.resolveDestination ?? createResolveDestination({ complete: freeModel });
  const openKeys = options.openKeys ?? createRunKeys({ store: new SqliteVaultKeyStore(options.appDatabase), logger: new Logger("ChatTurn") });

  return async (job) => {
    const parsed = parseAgentRunPayload(CHAT_TURN_KIND, job.run.payload);
    if (!parsed?.success) {
      throw new RunFailedError(`The chat-turn payload is invalid: ${parsed ? parsed.error.message : "unknown kind"}`, false);
    }
    const turn = parsed.data as ChatTurnPayload;
    // Antes de tudo: `/compact`, roteadora, titulo, `/email`, `fallback:` e o modo modelo leem este texto (#446). A pessoa
    // avisada que mandou enviar mesmo assim passa (ADR 0062).
    if (!turn.allowSensitive) refuseSensitiveData(turn.text);
    const models = options.models ?? createPersonModels(modelStateSources(job.store, options.appDatabase));
    // A porta e da execucao: o que sai dela (resultado ou erro) sai mascarado, e no fim as chaves sao esquecidas.
    const keys = openKeys(job.run);
    const { outcome, question } = await usingRunKeys(keys, async (): Promise<{ outcome: unknown; question?: string }> => {
      const free = await openFreeRun(job, options.freeUsage ?? {}, (value) => keys.hide(value));
      const decision = free ? freeTurnDecision(free, turn.model) : await models.decide(job.run.userId, turn.model);
      const ctx = createTurnContext({
        job,
        turn,
        workspace: (await touchesGmail({ store: job.store, run: job.run, turn })) ? options.workspace.withoutPlaces() : options.workspace,
        appDatabase: options.appDatabase,
        providers,
        decision,
        models,
        free,
        generalAgent: options.generalAgent,
        history: options.history,
        freeModel,
        freeSchema: options.freeSchema,
        keys,
      });
      // `/compact [instrucao]` e do servidor (como o `/email`): resume a conversa e responde com uma linha, sem passar pela roteadora. O
      // `claude_code` tem o `/compact` dele e a conversa dele fica la.
      const work = async (): Promise<{ outcome: unknown; question?: string }> => {
        // Antes de qualquer leitura do `/email`, que marca a conversa para sempre.
        const refused = await refusedCommand(ctx);
        if (refused) return { outcome: { text: refused } };
        const compact = ctx.model.requested?.provider === "claude_code" ? null : parseCompactCommand(ctx.turn.text);
        if (compact) return { outcome: { text: await compactConversation(ctx, compact) } };
        // Quem nao tem saldo nem chave nao gasta o modelo do app: a roteadora e o caminho rapido sao dele e ficam atras do mesmo
        // portao do modelo da pessoa. Quem tem chave de provedor de modelo utilizavel, ainda sem modelo escolhido, segue; a de
        // servico (Exa, GitHub) ou a recusada nao conta. Com `resolveDestination` injetada (testes), nao ha portao (#491).
        const failure = options.resolveDestination || free || decision.ok || ctx.model.requested?.provider === "claude_code" ? undefined : modelDecisionError(decision);
        // O portao e do Roteador: a nova tentativa que ja tem a decisao nao a chama, e o agente dela pode ter modelo proprio.
        if (failure && !(await recordedDecision(ctx)) && !(await hasUsableProviderKey(modelStateSources(job.store, options.appDatabase), job.run.userId))) {
          throw new RunFailedError(failure, false);
        }
        const destination = destinations.require(await resolveDestination(ctx));
        const outcome = await destination.run(ctx);
        if (typeof (outcome as { text?: unknown } | undefined)?.text !== "string") {
          throw new RunFailedError(`The destination "${destination.name}" returned no text`, false);
        }
        return { outcome, question: await waitingSpeech(job.store, job.run, new SqliteWriteRequestStore(options.appDatabase)) };
      };
      // O teto do pedido gratis falha a execucao com o motivo dele, ainda que um destino tenha engolido o erro da chamada.
      try {
        const done = await work();
        free?.signal.throwIfAborted();
        return done;
      } catch (error) {
        free?.signal.throwIfAborted();
        throw error;
      }
    });
    // O agente parou numa pergunta (`ask_user`, ADR 0046) ou num pedido de aprovacao (ADR 0095): o turno acaba com ela como
    // resposta e a execucao fica Aguardando resposta.
    return question === undefined ? outcome : awaitingUser({ ...(outcome as object), text: question });
  };
}
