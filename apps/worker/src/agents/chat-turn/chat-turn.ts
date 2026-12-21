import { awaitingUser, type HistorySettings, type JobHandler, type ModelSelection, type ResolvedModel, RunFailedError } from "@repo/agents";
import { DEFAULT_TURN_KIND } from "@repo/agents/store";
import { parseAgentRunPayload } from "@repo/contracts/agent-runs";
import type { AgentWorkspace } from "@repo/domain";
import type { ChoiceCompletion, SchemaCompletion } from "@repo/routing";
import type { SqliteDatabase } from "@repo/sqlite";
import { createFreeModel } from "../free-model/free-model";
import type { GeneralAgentEnvironment } from "../general-agent/environment";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";
import { askedQuestion } from "./ask-user/ask-user";
import { parseCompactCommand } from "./commands";
import { createTurnContext } from "./context";
import type { ChatTurnPayload, Destination, ProviderTurn } from "./destination";
import { compactConversation } from "./history";
import { createDestinationRegistry, createProviderRegistry } from "./registry";
import { createResolveDestination, type ResolveDestination } from "./route";
import { DEFAULT_DESTINATIONS, DEFAULT_PROVIDER_TURNS } from "./wiring";

/** O tipo de execucao e de job do turno de conversa: e por ele que o worker acha este handler. */
export const CHAT_TURN_KIND = DEFAULT_TURN_KIND;

export interface ChatTurnHandlerOptions {
  workspace: AgentWorkspace;
  /** O `app.db`. */
  appDatabase: SqliteDatabase;
  /** O modelo do ambiente (`AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`) e como ele sai do catalogo; o mesmo do agente geral. */
  agent?: { provider?: string; model?: string; resolveModel?: (selection: ModelSelection) => Promise<ResolvedModel> };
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
  const { provider, model, resolveModel } = options.agent ?? {};
  const fallback = provider && model ? { provider, model } : undefined;

  return async (job) => {
    const parsed = parseAgentRunPayload(CHAT_TURN_KIND, job.run.payload);
    if (!parsed?.success) {
      throw new RunFailedError(`The chat-turn payload is invalid: ${parsed ? parsed.error.message : "unknown kind"}`, false);
    }
    const turn = parsed.data as ChatTurnPayload;
    // Antes de tudo: `/compact`, roteadora, titulo, `/email`, `fallback:` e o modo modelo leem este texto (#446).
    refuseSensitiveData(turn.text);
    const ctx = createTurnContext({
      job,
      turn,
      workspace: options.workspace,
      appDatabase: options.appDatabase,
      providers,
      fallback,
      resolveModel,
      generalAgent: options.generalAgent,
      history: options.history,
      freeModel,
      freeSchema: options.freeSchema,
    });
    // `/compact [instrucao]` e do servidor (como o `/email`): resume a conversa e responde com uma linha, sem passar pela roteadora. O
    // `claude_code` tem o `/compact` dele e a conversa dele fica la.
    const compact = ctx.model.requested?.provider === "claude_code" ? null : parseCompactCommand(ctx.turn.text);
    if (compact) return { text: await compactConversation(ctx, compact) };
    const destination = destinations.require(await resolveDestination(ctx));
    const outcome = await destination.run(ctx);
    if (typeof (outcome as { text?: unknown } | undefined)?.text !== "string") {
      throw new RunFailedError(`The destination "${destination.name}" returned no text`, false);
    }
    // O agente parou numa pergunta (`ask_user`, ADR 0046): o turno acaba com ela como resposta e a execucao fica Aguardando resposta.
    const question = await askedQuestion(job.store, job.run);
    return question === undefined ? outcome : awaitingUser({ ...outcome, text: question });
  };
}
