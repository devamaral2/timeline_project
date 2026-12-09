import type { ArtifactType } from "../artifacts/artifact.dto";
import type { ProjectDto } from "../tasks/task.dto";
import type { AgentTaskStatus, AgentRequestKind, TaskSituation } from "../tasks/task-types";
import type { AgentTraceDto } from "./agent-trace.dto";
import type { ModelProvider, ModelSelection } from "./model.dto";

/**
 * Por onde o pedido anda: `steps` desdobra o pedido em passos de agentes de
 * entidade (ADR 003); `hermes` entrega a mensagem ao Hermes (ADR 004); `model`
 * conversa com o modelo que o usuario escolheu, que usa a agenda pelo MCP (ADR 0019); `voice`
 * transforma uma fala numa tarefa; `food` calcula os nutrientes de um alimento; `local` e a conversa com o Claude Code da
 * maquina da pessoa (ADR 0032): a API nao a executa, so a registra pelo relato do desktop.
 */
export type RequestRoute = "steps" | "hermes" | "model" | "voice" | "food" | "local";

/**
 * O perfil de agente que atendeu um turno ou um passo (spec #321, ADR 0038): o conjunto fixo de instrucoes, skills,
 * ferramentas, modelo padrao e limites com que uma instancia do pi nasce. Ausente nos turnos que nenhum perfil atendeu
 * (os do Hermes antigo, a acao sobre a propria conversa).
 */
export type AgentProfileName = "entidades" | "refeicoes" | "email" | "whatsapp" | "geral";

/** Um perfil que a pessoa pode escolher: o nome e o rotulo que as telas mostram ("E-mail e treinos"). */
export interface AgentOptionDto {
  name: AgentProfileName;
  label: string;
}

/**
 * `GET /api/requests/agents`: os perfis de agente disponiveis para quem pede, na ordem em que as telas os listam. Os
 * perfis so do dono (e-mail, WhatsApp) so vem para o dono, e sem os agentes pi neste ambiente a lista vem vazia.
 */
export interface AgentOptionsDto {
  agents: AgentOptionDto[];
}

/** Por que um pedido falhou. */
export type RequestErrorCode =
  | "invalid_input"
  | "forbidden"
  | "limit_reached"
  | "conflict"
  | "unavailable"
  | "cancelled"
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
  /** O agente interno que executa o passo; o nome de um perfil (`AgentProfileName`) quando o passo e de um agente pi. */
  agent: string;
  label: string;
  status: AgentTaskStatus;
  errorCode?: string;
  /** Linhas da consulta, so no passo de consulta. */
  result?: RequestQueryResult;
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

/** Quem respondeu um turno: o provedor e, quando se sabe qual foi, o id do modelo nele. */
export interface TurnResponderDto {
  provider: ModelProvider;
  model?: string;
  /** O turno foi feito pelo Hermes, que usou esse modelo; ausente nos demais. */
  hermes?: boolean;
}

/**
 * Um turno da conversa: a mensagem da pessoa e o que o agente fez com ela. E o que `RequestDto` mostra de um pedido,
 * menos a identidade da tarefa, que e uma so para a conversa inteira.
 */
export interface RequestTurnDto {
  /** O `clientMessageId` da mensagem; as entradas e os passos do turno levam o mesmo id. */
  id: string;
  route: RequestRoute;
  /** Nasce na rota do turno (`preparing` ou `queued`); o ultimo turno aberto da conversa e o status da tarefa. */
  status: AgentTaskStatus;
  /** A mensagem da pessoa, inteira. */
  text: string;
  createdAt: string;
  /** Quando o turno terminou; ausente enquanto esta aberto. */
  finishedAt?: string;
  steps: RequestStepDto[];
  entities: RequestEntityDto[];
  /** O perfil de agente que atendeu o turno. */
  agent?: AgentProfileName;
  /** A resposta do agente, ou o que falhou. */
  message?: string;
  errorCode?: RequestErrorCode;
  progress?: string;
  trace?: AgentTraceDto;
  /**
   * Cada turno tem o seu: uma conversa pode ter varios. Ausente quando nenhum modelo respondeu (a acao sobre a
   * propria conversa) ou o turno ainda nao tem destino.
   */
  answeredBy?: TurnResponderDto;
}

/**
 * Um pedido ao agente (`GET /api/requests/:id`): o que entrou, os passos com o
 * estado de cada um e, no fim, a resposta. Na rota por passos, todo texto de
 * sucesso e predefinido; nada ali passa por modelo.
 */
export interface RequestDto {
  id: string;
  kind: AgentRequestKind;
  route: RequestRoute;
  status: AgentTaskStatus;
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
  /** O perfil de agente que atendeu o pedido; nos turnos de uma conversa, o do ultimo. */
  agent?: AgentProfileName;
  /** A resposta do agente, ou o que falhou. */
  message?: string;
  errorCode?: RequestErrorCode;
  /** O que o agente esta fazendo agora; some quando o pedido termina.*/
  progress?: string;
  /** O rastro do pedido, para a aba "Processo". */
  trace?: AgentTraceDto;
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
  /**
   * So na conversa local (`route: "local"`): o id da sessao do Claude Code que a identifica (a chave do relato), para o
   * desktop de origem retomar a mesma sessao. Ausente nas demais.
   */
  localSessionId?: string;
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

/** `POST /api/requests/hermes`. Responde `202` com o pedido. So existe quando o servidor liga o Hermes. */
export interface StartHermesRequestInput {
  userId: string;
  text: string;
  sessionId?: string;
  clientMessageId: string;
  /** O projeto do pedido, como em `StartRequestInput.projectId`. */
  projectId?: string;
}

/** `POST /api/requests/voice`. Responde `202 { requestId }`; a tarefa criada aparece em `entities`. */
export interface StartVoiceRequestInput {
  transcript: string;
  clientMessageId?: string;
}

export interface StartRequestResponse {
  requestId: string;
}
