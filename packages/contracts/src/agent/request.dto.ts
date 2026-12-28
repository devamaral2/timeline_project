import type { ArtifactType } from "../artifacts/artifact.dto";
import type { PersonAgentIcon } from "../person-agents";
import type { ProjectDto } from "../tasks/task.dto";
import type { TaskSituation } from "../tasks/task-types";
import type { AgentTraceDto } from "./agent-trace.dto";
import type { ModelEffort, ModelProvider, ModelSelection } from "./model.dto";
import type { LocalResponderDto } from "../tasks/local-chat-report";
import type { LocalMachineDto } from "../machine-turns";

/**
 * Por onde o pedido anda: `steps` desdobra o pedido em passos de agentes de
 * entidade (ADR 003); `model` conversa com o modelo que o usuario escolheu, que usa a agenda pelo MCP (ADR 0019); `voice`
 * transforma uma fala numa tarefa; `food` calcula os nutrientes de um alimento; `local` e a conversa com um programa da
 * maquina da pessoa (ADR 0032): a API nao a executa, so a registra pelo relato do desktop.
 */
export type RequestRoute = "steps" | "model" | "voice" | "food" | "local";

/**
 * O estado de um pedido lido da API de pedidos (`GET /api/requests*`): as mesmas palavras que web, Android, desktop e MCP
 * leem hoje. A execucao de agente so tem cinco estados; `waiting` e `interrupted` saem da fase dela.
 */
export type RequestStatus = "queued" | "running" | "waiting" | "completed" | "failed" | "cancelled" | "interrupted";

/**
 * O tipo de um pedido na API de pedidos: a conversa, o pedido avulso, a execucao de uma tarefa agendada e os dois pedidos
 * que so se leem e se cancelam por id: o conteudo salvo (`save_content`) e a transcricao de video
 * (`save_content_with_transcription`).
 */
export type RequestKind = "chat" | "request" | "cron_run" | "save_content" | "save_content_with_transcription";

/** Por que um pedido falhou. */
export type RequestErrorCode =
  | "invalid_input"
  | "forbidden"
  | "limit_reached"
  /**
   * O sanitizador ou a roteadora viram uma senha, chave ou dado pessoal no pedido: nada seguiu adiante. O `message` do
   * pedido traz o texto com o tipo (`sensitiveDataText`).
   */
  | "sensitive_data"
  /**
   * Um conteudo de fora tentava dar ordens ao agente e a execucao parou, sem nova tentativa (#449). O `message` do pedido diz de
   * onde ele veio (`promptInjectionText`).
   */
  | "prompt_injection"
  | "conflict"
  | "unavailable"
  | "cancelled"
  /** O modelo padrao (ou o da conversa) nao tem chave em vigor no vault. */
  | "model_key_missing"
  /** O provedor recusou a chave da pessoa durante a execucao. */
  | "model_key_refused"
  /** O modelo ou o provedor saiu do catalogo. */
  | "model_retired"
  /** A chave da pessoa esta sem credito no provedor, ou chegou ao limite de gasto dela. */
  | "model_no_credit"
  /** O modelo parou sem escrever nada por falta de espaco no contexto ou na resposta. */
  | "model_no_room"
  /** O uso gratis (spec #436): o total acabou, o teto de passos do pedido, o app sem a chave gratis, o modelo so do administrador. */
  | "free_limit_reached"
  | "free_step_limit"
  | "free_unavailable"
  | "admin_only_model"
  | "internal";

/** Tela em que o usuario estava. So ids: o agente busca os dados ele mesmo. */
export interface RequestScreenContext {
  screen: string;
  entityId?: string;
}

/** As linhas de uma consulta, limitadas pelo servidor. */
export interface RequestQueryResult {
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
}

/** Um passo do pedido; o `label` ja e o texto predefinido que a caixa mostra. */
export interface RequestStepDto {
  id: string;
  /** O agente interno que executa o passo. */
  agent: string;
  label: string;
  status: RequestStatus;
  errorCode?: string;
  /** Linhas da consulta, so no passo de consulta. */
  result?: RequestQueryResult;
}

/** Uma tarefa agendada criada por um pedido (o cartao do chat); `awaitingActivation` e o estado na hora da leitura. */
export interface RequestScheduledTaskDto {
  id: string;
  name: string;
  awaitingActivation: boolean;
}

/** Uma tarefa ou artefato que o pedido criou ou alterou. */
export interface RequestEntityDto {
  kind: "task" | "artifact";
  id: string;
  name: string;
  /** So para `kind: "artifact"`. */
  artifactType?: ArtifactType;
  operation: "create" | "update" | "delete";
  /** As relacoes que o pedido aplicou entre esta entidade e as outras. */
  linkedTo: Array<{ kind: "task" | "artifact"; id: string }>;
}

/** Quem respondeu um turno: o provedor e, quando se sabe qual foi, o id do modelo nele e o esforco com que rodou. */
export interface TurnResponderDto {
  provider: ModelProvider;
  model?: string;
  effort?: ModelEffort;
}

/** O agente da pessoa que atendeu um turno (spec #509): o nome e o icone que tinha quando foi escolhido. */
export interface TurnAgentDto {
  id: string;
  name: string;
  icon: PersonAgentIcon;
}

/** Uma opcao da pergunta do Roteador (spec #509): o que fazer e quem atende. */
export interface TurnOptionDto {
  id: string;
  /** O texto da opcao; e tambem a mensagem de quem a toca. */
  text: string;
  /** O agente que atende; ausente quando e a Conversa. */
  agent?: TurnAgentDto;
}

/** A opcao tocada: a execucao que perguntou (`RequestTurnDto.runId`) e o id da opcao. */
export interface AnswerToInput {
  runId: string;
  optionId: string;
}

/** Como a validade do cache foi obtida: garantida pelo provedor, estimada pelo contrato ou gerenciada dinamicamente. */
export type CacheTtlKind = "guaranteed" | "estimated" | "provider_managed";

/** Resumo de cache e consumo de tokens de um turno (agregado das rodadas do modelo). */
export interface TurnCacheSummaryDto {
  rounds: number;
  inputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
  /** Tokens em cache na ultima rodada (prefixo quente disponivel para a proxima consulta). */
  cachedTokens: number;
  /** Fracao (0..1) de tokens de entrada atendidos pelo cache no turno. */
  hitRate?: number;
  costUsd: number;
  /** Economia liquida acumulada no turno (USD; negativa quando apenas aqueceu o cache). */
  savingsUsd?: number;
  /** Economia bruta obtida nas leituras de cache (USD). */
  readSavingsUsd?: number;
  /** Sobretaxa acumulada de gravacao de cache (USD). */
  writePremiumUsd?: number;
  ttlSeconds?: number;
  expiresAt?: string;
  ttlKind?: CacheTtlKind;
}

/**
 * Um turno da conversa: a mensagem da pessoa e o que o agente fez com ela. E o que `RequestDto` mostra de um pedido,
 * menos a identidade da tarefa, que e uma so para a conversa inteira.
 */
export interface RequestTurnDto {
  /** O `clientMessageId` da mensagem; as entradas e os passos do turno levam o mesmo id. */
  id: string;
  /**
   * A execucao de agente (`AgentRunDto.id`) que rodou o turno: e como a thread leva uma execucao ao turno dela no chat
   * (spec 364, ticket 367), ja que o `id` do turno e o `clientMessageId` e nao o da execucao.
   */
  runId?: string;
  route: RequestRoute;
  /** O ultimo turno aberto da conversa e o status dela. */
  status: RequestStatus;
  /** A mensagem da pessoa, inteira. */
  text: string;
  createdAt: string;
  /** Quando o turno terminou; ausente enquanto esta aberto. */
  finishedAt?: string;
  steps: RequestStepDto[];
  entities: RequestEntityDto[];
  /** As tarefas agendadas que o turno criou, como estao agora; ausente quando nenhuma. */
  scheduledTasks?: RequestScheduledTaskDto[];
  /** A resposta do agente, ou o que falhou. */
  message?: string;
  /**
   * So no turno local aberto que o computador relata aos poucos (ADR 0093): o texto da resposta ate agora. E um rascunho, nunca
   * a resposta: some quando o turno termina, e `message` so existe no fim (`waiting` com `message` e uma pergunta a pessoa).
   */
  draft?: string;
  errorCode?: RequestErrorCode;
  progress?: string;
  trace?: AgentTraceDto;
  /**
   * Cada turno tem o seu: uma conversa pode ter varios. Ausente quando nenhum modelo respondeu (a acao sobre a
   * propria conversa) ou o turno ainda nao tem destino.
   */
  answeredBy?: TurnResponderDto;
  /** Ausente quando quem respondeu foi a Conversa ou um destino do app (consulta, registro, configuracao). */
  agent?: TurnAgentDto;
  /** So no turno em que o Roteador perguntou (a pergunta esta em `message`): as respostas prontas. */
  options?: TurnOptionDto[];
  /** So no turno que nasceu de uma opcao tocada: a pergunta que ele responde, para "Tentar de novo" manda-la de volta. */
  answerTo?: AnswerToInput;
  /**
   * O produto abriu este turno depois que a pessoa decidiu os pedidos de aprovacao (spec #569): o `text` nao e mensagem
   * dela, e a tela nao o mostra como tal.
   */
  continuation?: true;
  /** Consumo, cache e economia acumulados no turno. */
  cache?: TurnCacheSummaryDto;
}

/**
 * Um pedido ao agente (`GET /api/requests/:id`): o que entrou, os passos com o
 * estado de cada um e, no fim, a resposta. Na rota por passos, todo texto de
 * sucesso e predefinido; nada ali passa por modelo.
 */
export interface RequestDto {
  id: string;
  kind: RequestKind;
  route: RequestRoute;
  status: RequestStatus;
  title: string;
  /** O projeto do pedido: todo pedido tem um. */
  project: ProjectDto;
  /** Quando o pedido termina, o que o usuario decidiu dele; nasce `to_review`. Ausente enquanto esta aberto. */
  situation?: TaskSituation;
  /** O primeiro pedido da sessao; ausente quando este e o primeiro. */
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
  /** O que o usuario escreveu ou falou. */
  text?: string;
  steps: RequestStepDto[];
  entities: RequestEntityDto[];
  /** As tarefas agendadas que o turno criou, como estao agora; ausente quando nenhuma. */
  scheduledTasks?: RequestScheduledTaskDto[];
  /** A resposta do agente, ou o que falhou. */
  message?: string;
  /** O rascunho do turno local aberto, como em `RequestTurnDto.draft`. */
  draft?: string;
  errorCode?: RequestErrorCode;
  /** O que o agente esta fazendo agora; some quando o pedido termina. */
  progress?: string;
  /** O rastro do pedido, para a aba "Processo". */
  trace?: AgentTraceDto;
  /** As opcoes da pergunta do Roteador no turno mais recente. */
  options?: TurnOptionDto[];
  /** Consumo, cache e economia do turno mais recente. */
  cache?: TurnCacheSummaryDto;
  /**
   * O provedor, o modelo e o esforco que o usuario escolheu para o pedido: quem responde na rota `model` e quem
   * roda os agentes da rota `steps` (consulta, escrita e edicao). Ausente quando o pedido nao levou escolha.
   */
  model?: ModelSelection;
  /**
   * So na conversa (`kind: "chat"`): os turnos em ordem. `text`, `steps`, `entities`, `message`, `errorCode`, `progress`,
   * `trace` e `status` da conversa espelham o ultimo turno, e `turnId` diz qual e. Ausente nos demais pedidos e na
   * lista de pedidos (`GET /api/requests`), que nao traz turnos.
   */
  turns?: RequestTurnDto[];
  turnId?: string;
  /** So na conversa local (`route: "local"`): o programa da maquina que respondeu e o modelo do ultimo turno. */
  local?: LocalResponderDto;
  /**
   * So na conversa local (`route: "local"`): o id da sessao no programa, que com ele a identifica (a chave do relato), para o
   * desktop de origem retomar a mesma sessao. Ausente nas demais.
   */
  localSessionId?: string;
  /**
   * So na conversa local do modelo do computador (ADR 0093): o computador que guarda o historico dela, ligado ou nao. Com o computador
   * ligado a conversa continua pelo web; sem ele (desligado, removido, ou conversa de outro programa) so se le.
   */
  localMachine?: LocalMachineDto;
  /**
   * So na conversa (`kind: "chat"`): a opcao "Pular revisao", que nasce ligada. Ligada, o turno que termina bem deixa a
   * situacao `reviewed` e a conversa vai para Finalizadas; desligada, e num turno que falhou ou foi interrompido, deixa `to_review`. Ausente nos demais pedidos.
   */
  skipReview?: boolean;
  /**
   * So numa conversa (`kind: "chat"`): "Guardada", que nasce desligada. Ligada, todo turno fecha `bookmarked` (ate o que falha) e
   * `skipReview` fica desligado: Revisada e Guardada se excluem, e as duas desligadas deixam a conversa `to_review`
   * (icones embaixo da ultima resposta do chat). Ausente nos demais pedidos.
   */
  bookmarked?: boolean;
}

/**
 * `PUT /api/requests/:requestId/skip-review`, com `{ skipReview }` ou `{ choice }` (`reviewed`, `bookmarked` ou `to_review`):
 * a escolha que ficou (as duas flags e `choice`), a situacao da conversa (se ela ja terminou o turno) e a frase pronta.
 */
export interface ConversationSkipReviewDto {
  skipReview: boolean;
  bookmarked: boolean;
  choice: TaskSituation;
  situation?: TaskSituation;
  message: string;
}

/** `POST /api/requests`. Responde `202 { requestId }`. */
export interface StartRequestInput {
  userId: string;
  text: string;
  context?: RequestScreenContext;
  /** O primeiro pedido da sessao que este continua. */
  sessionId?: string;
  /** Estavel por mensagem: reenviar o mesmo id devolve o pedido ja aceito. */
  clientMessageId?: string;
  /**
   * A opcao tocada da pergunta do Roteador (pede `sessionId`): o pedido vai direto ao agente dela, com o texto da opcao.
   * Sem ela, a mensagem e uma resposta escrita.
   */
  answerTo?: AnswerToInput;
  /** A pessoa leu o aviso de dado sensivel e escolheu enviar mesmo assim (ADR 0062): vale so para esta mensagem. */
  allowSensitive?: boolean;
  /**
   * O provedor, o modelo e o esforco que o campo do chat mostra: os agentes do pedido rodam com ele. Sem escolha,
   * vale o modelo do servidor. Um provedor sem chave ou um modelo fora da lista responde 400.
   */
  model?: ModelSelection;
  /** O projeto do pedido: vale sobre o da sessao e precisa ser do usuario. Sem ele, vale o do primeiro pedido da sessao, ou `diario`. */
  projectId?: string;
}

/**
 * O tipo da entidade que a tela de detalhe esta editando. O artefato carrega o
 * tipo (`food_artifact`, `sleep_artifact`, `training_artifact`, `skill_artifact`,
 * `agent_artifact`); `artifact` e o de texto. O servidor confere contra a
 * entidade real.
 */
export type RequestEditEntityType =
  | "task"
  | "artifact"
  | "food_artifact"
  | "sleep_artifact"
  | "training_artifact"
  | "skill_artifact"
  | "agent_artifact";

/** `POST /api/requests/edit`: um pedido de edicao da entidade aberta na tela. Responde `202 { requestId }`. */
export interface StartEditRequestInput {
  userId: string;
  text: string;
  entityType: RequestEditEntityType;
  entityId: string;
  /** O provedor, o modelo e o esforco que o campo do detalhe mostra; as mesmas regras de `StartRequestInput.model`. */
  model?: ModelSelection;
}

/** `POST /api/requests/voice`. Responde `202 { requestId }`; a tarefa criada aparece em `entities`. */
export interface StartVoiceRequestInput {
  transcript: string;
  clientMessageId?: string;
}

export interface StartRequestResponse {
  requestId: string;
}
