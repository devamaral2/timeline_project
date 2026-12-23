import type {
  AgentCapability,
  AgentRunSetup,
  AnyAgentTool,
  CompleteStructuredInput,
  CompleteStructuredResult,
  ModelChoice,
  ResolvedChoice,
  RunAgentResult,
} from "@repo/agents";
import type { AgentRun, AgentsStore } from "@repo/agents/store";
import type { ContentOrigin } from "@repo/contracts";
import type { AgentRunPayload, AgentRunUpdateData, AgentRunUpdateType, RoutedAgent } from "@repo/contracts/agent-runs";
import type { AgentWorkspace, ArtifactModel } from "@repo/domain";
import type { SchemaCompletion } from "@repo/routing";
import type { SqliteDatabase } from "@repo/sqlite";
import type { z } from "zod";
import type { RunUpdatesPort } from "../domain-capability/run-updates-port";
import type { GeneralAgentEnvironment } from "../general-agent/environment";
import type { InternetSource } from "../injection-guard/guard";
import type { Helper } from "../model-choice/helper";
import type { RouterCredential } from "../model-choice/router-model";
import type { RunKeys } from "../run-keys/run-keys";

/**
 * O contrato dos destinos de um turno de conversa (kind `chat-turn`, D4 do plano da #352). Um turno e uma execucao; o
 * handler (`chat-turn.ts`) valida o payload, monta o `TurnContext`, escolhe o destino e roda `Destination.run`. Cada fatia
 * (S09 a S13) implementa so um arquivo contra estas formas: ver o `README.md` desta pasta para quem e dono de quê.
 */

/** O payload do turno, ja validado por `@repo/contracts/agent-runs`. */
export type ChatTurnPayload = AgentRunPayload<"chat-turn">;

/** O id do provedor de uma escolha: um do catalogo (spec #434) ou `claude_code`. */
export type ModelProvider = AgentRunUpdateData<"answered.by">["provider"];

/**
 * O que o destino devolve: o texto final da resposta. Vai inteiro para `agent_runs.result` (o mesmo formato do agente
 * geral) e e o que o proximo turno le como a resposta deste (`TurnContext.history`). Um `RunAgentResult` ja serve.
 */
export interface TurnOutcome {
  text: string;
}

/** Uma troca anterior da conversa: so o texto (ADR 0019, item 8). */
export interface HistoryEntry {
  role: "user" | "assistant";
  text: string;
  /** O resumo da conversa (`agent_conversations.meta.summary`), que vem como a primeira entrada quando as trocas antigas foram resumidas. */
  summary?: true;
}

/**
 * Os tipos de atualizacao que um destino escreve: o vocabulario do produto. O ciclo da execucao e a conversa do pi sao do runtime.
 * `role.applied`, `capability.unavailable` e `mcp.connected` sao o que a montagem do papel do agente geral conta (ADR 0051);
 * `screen.wait`, a ferramenta da tela que espera a pessoa (#438).
 */
export const TURN_UPDATE_TYPES = [
  "routing.decision",
  "step.started",
  "step.finished",
  "entity.touched",
  "usage",
  "progress",
  "title",
  "answered.by",
  "voice.parsed",
  "role.applied",
  "capability.unavailable",
  "mcp.connected",
  // O computador da pessoa ligando, esperando vaga, pronto ou que nao ligou (ADR 0064).
  "computer.state",
  "screen.wait",
] as const satisfies readonly AgentRunUpdateType[];

export type TurnUpdateType = (typeof TURN_UPDATE_TYPES)[number];

export type StepStatus = AgentRunUpdateData<"step.finished">["status"];

/** O passo (`RequestStepDto`) de um pedido: `id` abre e fecha o mesmo passo. */
export interface StepInit {
  id: string;
  /** Quem faz o passo (`router`, `query`, `entity`, `agent`...). */
  agent: string;
  label: string;
}

/** Um passo aberto: fecha uma vez; fechar de novo nao grava nada. */
export interface TurnStep {
  readonly id: string;
  /** Fecha o passo. `result` e o resultado de uma consulta (colunas e linhas) quando o passo e uma. */
  finish(status: Exclude<StepStatus, "queued" | "running">, extra?: { errorCode?: string; result?: AgentRunUpdateData<"step.finished">["result"] }): Promise<void>;
}

/** Uma tarefa ou artefato tocado; o `name` e opcional: a leitura o resolve no `app.db` de agora. */
export type TouchedEntity = AgentRunUpdateData<"entity.touched">;

/**
 * A escrita do log de atualizacoes da execucao. A posse do job (o fence) fica dentro: um worker atrasado, de um lease que
 * venceu, e recusado (`LeaseLostError`) e nada e gravado. Cada escrita e conferida contra o esquema do tipo; um dado
 * invalido e erro de programacao do destino e falha a execucao.
 */
export interface TurnUpdates {
  /** Acrescenta uma atualizacao do produto. */
  write<T extends TurnUpdateType>(type: T, data: AgentRunUpdateData<T>): Promise<void>;
  /** Abre um passo (`step.started`, status `running`). */
  startStep(init: StepInit): Promise<TurnStep>;
  /**
   * Abre o passo, roda `fn` e o fecha: `completed` se voltou, `cancelled` se a execucao foi cancelada, `failed` se lancou
   * (o erro sobe). Com o lease perdido ou o worker desligando nada e gravado.
   */
  withStep<T>(init: StepInit, fn: (step: TurnStep) => Promise<T>): Promise<T>;
}

/** Onde a capability de dominio registra o que tocou (a porta dela); `TurnUpdates` a implementa sobre o log da execucao. */
export type TouchedRecorder = RunUpdatesPort;

/** O que o destino pode fazer em `app.db`: o espaco de trabalho do dominio e a capability de ferramentas ja ligada a execucao. */
export interface TurnDomain {
  readonly workspace: AgentWorkspace;
  /** O `app.db` (so o destino que precisa de SQL direto, como a consulta, o usa). */
  readonly database: SqliteDatabase;
  /**
   * A capability de dominio ligada ao usuario, ao projeto e a execucao deste turno, que registra o que toca como
   * `entity.touched`. `model` marca os artefatos que a IA escreve (por padrao, a escolha do turno).
   */
  capability(options?: { model?: ArtifactModel }): AgentCapability;
  /** Os tipos de artefato da pessoa (ADR 0074), com a mesma ligacao; ausente quando o espaco nao os alcanca. */
  customArtifacts(options?: { model?: ArtifactModel }): AgentCapability | undefined;
}

/** A criacao de tarefas agendadas do chat (S26): so o turno de conversa a tem, a execucao agendada nao. */
export interface TurnScheduling {
  /** A capability `scheduling` (`create_scheduled_task`) ligada ao usuario, ao projeto e a execucao deste turno, com a posse do job. */
  capability(): AgentCapability;
}

/** A escolha de modelo do turno, como dado; resolver no pi e `resolve`. O `claude_code` nao passa pelo pi. */
export interface TurnModel {
  /** O que a conversa escolheu (`payload.model`), inclusive o `claude_code`, que nao passa pelo pi. */
  readonly requested: ModelChoice | undefined;
  /**
   * A escolha das chamadas do pi neste turno (`decideModel`): a da conversa, senao o padrao da pessoa. Ausente quando ela
   * nao tem nenhuma; presente tambem quando nao da para usar, e ai `resolve` diz por que.
   */
  readonly choice: ModelChoice | undefined;
  /**
   * O modelo do pi para a escolha (por padrao `choice`), com a chave da pessoa. Sem escolha, sem chave, com a chave recusada
   * ou com o modelo fora do catalogo: `RunFailedError` sem nova tentativa, com o `code` (`model_key_missing`...).
   */
  /**
   * `step: false` (titulo e resumo) nao conta no teto de passos de um pedido gratis (spec #436); fora dele nada muda.
   */
  resolve(choice?: ModelChoice, options?: { step?: boolean }): Promise<ResolvedChoice>;
  /**
   * O turno passa a ser do modelo proprio do agente que responde (spec #509): `choice` e `resolve` passam a ser os dele, com
   * a chave da pessoa, e o registro de uso passa a dizer o que responde (a vaga gratis volta). Modelo que nao da para usar:
   * `RunFailedError` com o `code` de sempre e o nome do agente. Sem agente, ou sem modelo proprio, nada muda.
   */
  follow(agent: RoutedAgent | undefined): Promise<void>;
}

/** O pedido ao turno de um provedor: o que o destino de modelo (S12) entrega. */
export interface ProviderTurnRequest {
  choice: ModelChoice;
  /** O texto do usuario neste turno. */
  prompt: string;
  /** As trocas anteriores da conversa (`TurnContext.history`). */
  history: readonly HistoryEntry[];
  /**
   * O agente da pessoa que responde, quando o modelo dele e deste provedor (spec #509): o turno leva o nome e o "Como
   * trabalhar" dele. Hoje so o `claude_code` recebe um: nos do pi o agente roda com o papel dele.
   */
  agent?: Pick<RoutedAgent, "name" | "how">;
}

/**
 * O gancho do ramo de modelo: como UM jeito de falar com o modelo roda o turno. O destino de modelo escolhe pelo provedor
 * da escolha. `pi.ts` (S12) serve `anthropic`, `openai` e `openrouter`; `claude-code.ts` (S13) serve `claude_code`. Cada um
 * escreve as atualizacoes (`usage`, `answered.by`, o rastro das ferramentas) pelo `ctx`.
 */
export interface ProviderTurn {
  readonly providers: readonly ModelProvider[];
  /** Serve tambem os provedores do catalogo que nenhum turno declara (o do pi); nunca o `claude_code`. */
  readonly catalog?: boolean;
  run(ctx: TurnContext, request: ProviderTurnRequest): Promise<TurnOutcome>;
}

export interface ProviderTurns {
  /** `undefined` quando nenhum turno serve o provedor. */
  get(provider: ModelProvider): ProviderTurn | undefined;
  /** O turno do provedor, ou `RunFailedError` sem nova tentativa. */
  require(provider: ModelProvider): ProviderTurn;
  providers(): ModelProvider[];
}

/** Tudo o que um destino recebe. Nada aqui expoe o fence: as escritas do turno passam por `updates`, `runAgent` e `completeStructured`. */
export interface TurnContext {
  /** A execucao do turno (`kind` `chat-turn`): dono, projeto, conversa. */
  readonly run: AgentRun;
  /** O payload validado. */
  readonly turn: ChatTurnPayload;
  readonly store: AgentsStore;
  /** Aborta no cancelamento, na perda do lease e no desligamento do worker. */
  readonly signal: AbortSignal;
  readonly updates: TurnUpdates & TouchedRecorder;
  /** O que o agente geral com papeis (ADR 0051) usa do ambiente do worker: os papeis, as skills, os MCPs externos e o MCP do app. */
  readonly generalAgent: GeneralAgentEnvironment;
  /** A porta das chaves de quem pediu o turno (`run-keys`): o `runAgent` e o `guardInternet` daqui ja mascaram o que ela carregou. */
  readonly keys: RunKeys;
  readonly domain: TurnDomain;
  readonly scheduling: TurnScheduling;
  readonly model: TurnModel;
  /** O Subagente da pessoa (`model-choice/helper`): o `runAgent` daqui ja para quando o modelo dele nao da para usar. */
  readonly helper: Helper;
  readonly providers: ProviderTurns;
  /**
   * O historico da conversa, da mais antiga a mais nova: o resumo das trocas antigas (quando ha) e o texto do usuario e a
   * resposta de cada turno recente que terminou antes deste, ate o orcamento `historyBudgetTokens` (item 6.4 do TDD do
   * servico do agente; `history.ts`). Vazio fora de uma conversa.
   */
  history(): Promise<readonly HistoryEntry[]>;
  /** O estado fino da execucao (`routing`, `waiting`...): o `phase` que a leitura compat mapeia. */
  setPhase(phase: string | null): Promise<void>;
  /**
   * Para o turno numa pergunta do Roteador: guarda a pergunta e as opcoes nos metadados da execucao (`ask_user`, ADR 0046) e
   * a grava como a fala do turno. Uma vez so: repetir nao grava outra fala.
   */
  ask(question: NonNullable<AgentRunUpdateData<"routing.decision">["question"]>): Promise<void>;
  /**
   * Renova o lease e confirma que o job ainda e deste turno, antes de uma escrita fora do banco (enviar um email): lanca
   * `LeaseLostError` se outra tentativa o assumiu e `RunCancelledError` se pediram o cancelamento.
   */
  confirmLease(): Promise<void>;
  /**
   * Roda um agente do pi com a posse do job e o cancelamento deste turno ja ligados (`runAgent`). O sinal tambem aborta no primeiro
   * prompt injection que a conferencia (`guardInternet`) achar: a execucao falha com `PromptInjectionError`. `options.signal` e mais um motivo
   * de parada do destino (a pessoa recusada pelo auth): o laco aborta com a razao dele.
   */
  runAgent(setup: AgentRunSetup, options?: { signal?: AbortSignal }): Promise<RunAgentResult>;
  /**
   * A capability com as tools que trazem conteudo de fora passando pela conferencia antes do modelo: no `sim` o turno para.
   * `only` escolhe quais tools (padrao: todas).
   */
  guardInternet(capability: AgentCapability, source: InternetSource, only?: (tool: AnyAgentTool) => boolean): AgentCapability;
  /**
   * A mesma conferencia para um texto de fora que nao vem de uma tool (o `AGENTS.md` do repositorio). Sem valor, pode ser usado; o
   * texto devolvido diz por que ficou retido. No sim, lanca o `PromptInjectionError` e a execucao para.
   */
  screenContent(text: string, origin: ContentOrigin): Promise<string | undefined>;
  /** O modelo e a chave do roteador deste turno: os do app ou os que a pessoa escolheu (#481). */
  routerCredential(): Promise<RouterCredential>;
  /**
   * O modelo barato na nuvem que preenche um esquema (spec #432), do caminho rapido do banco, com o modelo e a chave do
   * roteador da pessoa quando ela escolheu um. Sem chave, nunca responde.
   */
  readonly freeSchema: SchemaCompletion;
  /** `completeStructured` ligado a este turno: cada chamada grava a atualizacao `usage` e respeita o cancelamento. */
  completeStructured<S extends z.ZodType>(
    input: Omit<CompleteStructuredInput<S>, "run">,
  ): Promise<CompleteStructuredResult<z.output<S>>>;
}

/** Um destino do turno: para onde o pedido vai (`query`, `write`, `config`, `agent`, `model`). */
export interface Destination {
  /** Unico no registro; os nomes reais sao os de `routing.decision.destination` mais `model`. */
  readonly name: string;
  run(ctx: TurnContext): Promise<TurnOutcome>;
}
