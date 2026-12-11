import type {
  AgentProfileName,
  AgentRequestKind,
  ProjectDto,
  AgentTraceDto,
  ModelSelection,
  RequestEditEntityType,
  RequestErrorCode,
  RequestQueryResult,
  RequestRoute,
  RequestScreenContext,
} from "@repo/contracts";
import type { AgentTaskStatus, Situation } from "../../domain/sets";
import type { ProjectRef, ReviewChoice } from "../../domain";
import type { EditCandidate } from "./request-candidates";
import type { DispatchRoute, EntityKind, Expected, RequestAgent, RequestJobKind } from "./request-steps";

export type RequestStatus = AgentTaskStatus;
export type StepStatus = Exclude<RequestStatus, "waiting" | "awaiting_transcription">;

/** O que o pedido mostra de cada entidade que gravou, lido da propria entidade: nunca o texto bruto do pedido. */
export interface EntitySummary {
  name: string;
  taskKind?: string;
  artifactType?: string;
  startedAt?: string;
  estimatedFinishAt?: string;
  /** Inicio do texto do artefato. */
  text?: string;
  /** Ocorrencia de uma serie, ainda ligada a ela. */
  series?: boolean;
}

export interface EntityRef {
  kind: EntityKind;
  id: string;
}

/** Uma ligacao que a finalizacao aplicou: `from` pertence a `to` (o artefato à tarefa). */
export interface LinkRecord {
  from: EntityRef;
  to: EntityRef;
}

export interface FailedStep {
  agent: RequestAgent;
  errorCode: string;
}

/** O que o JEV de entrada escolheu: so escolhas, confiancas e medidas, nada do texto do usuario. */
export interface DispatchRecord {
  model?: string;
  latencyMs?: number;
  /** A resposta de cada pergunta de sim ou nao (`query`, `write`, `config`). */
  answers: Record<string, { choice: string; confidence: number; probability: number }>;
  /** As perguntas que deixaram o destino em duvida: um `yes` abaixo da certeza minima, ou mais de um `yes`. */
  uncertain: string[];
  /** O destino que o JEV escolheu. Ausente quando o pedido foi ao Hermes. */
  route?: DispatchRoute;
  /** O turno terminou perguntando o que falta para a tarefa agendada: a proxima mensagem da conversa e a resposta. */
  awaitsReply?: boolean;
  /** Por que o pedido foi ao Hermes sem ser uma tarefa de agente: duvida, JEV fora do ar, prefixo `fallback:`. */
  fallbackReason?: string;
  /** Quantas entidades o servidor entregou ao agente de escrita como candidatas a alteracao. */
  candidates?: { shortlisted: number; selected: number };
  /** So em pedidos antigos: perguntas reconhecidas que nao tinham agente. */
  unsupported?: string[];
}

/** A entidade aberta na tela de detalhe quando o pedido de edicao foi feito. */
export interface RequestTarget {
  entityType: RequestEditEntityType;
  entityId: string;
}

/** Como um pedido termina. O texto vira a mensagem do agente; o raciocinio e o rastro viram entradas. */
export interface RequestOutcome {
  /**
   * Numa conversa (`chat`), o turno que este fim encerra: quem o chama o leu do registro que carregou no comeco. Sem
   * ele, vale o turno em andamento. Um turno que ja terminou, ou que nao e mais o em andamento, nao e encerrado de novo.
   */
  turnId?: string;
  failedSteps?: FailedStep[];
  errorCode?: RequestErrorCode;
  /** A resposta do agente, ou o que falhou. */
  message?: string;
  /** O que o agente de explicacao pensou antes de escrever a mensagem. */
  thought?: string;
  /** O rastro que precisa sobreviver ao job (o do Hermes e o do modo modelo, que nao tem passos gravados). */
  trace?: AgentTraceDto;
}

/** Quando o pedido (ou o turno dele, numa conversa) foi feito: `turnAt` na conversa, `createdAt` fora dela. */
export function askedAt(request: Pick<RequestRecord, "turnAt" | "createdAt">): Date {
  return request.turnAt ?? request.createdAt;
}

export interface RequestRecord {
  id: string;
  userId: string;
  kind: AgentRequestKind;
  route: RequestRoute;
  status: RequestStatus;
  /** O nome da tarefa: o inicio do que o usuario pediu. */
  title: string;
  /** O projeto do pedido. */
  project: ProjectDto;
  /** O que o usuario decidiu do pedido; o fechamento grava `to_review` (numa conversa com "Pular revisao" ligada, `reviewed`). Ausente enquanto o pedido esta aberto. */
  situation?: Situation;
  /** So numa conversa (`kind: "chat"`): "Pular revisao", que nasce ligada. Ligada, o turno que termina bem fecha `reviewed`; desligada, e em todo turno que falha ou e interrompido, `to_review`. */
  skipReview?: boolean;
  /** So na conversa: "Guardada", que nasce desligada. Ligada, todo turno fecha `bookmarked` e `skipReview` fica desligado. */
  bookmarked?: boolean;
  /** O que o usuario escreveu ou falou, inteiro. Numa conversa, a mensagem do turno. */
  prompt: string;
  /**
   * So numa conversa (`kind: "chat"`): o turno que este registro descreve (o `clientMessageId` da mensagem). Tudo
   * o que e do turno (`prompt`, `status`, `answer`, `trace`, `errorCode`, `failedSteps`, `dispatch`, `route`) vem dele.
   */
  turnId?: string;
  /** Numa conversa, quando a mensagem do turno chegou; `createdAt` e o da conversa. */
  turnAt?: Date;
  context?: RequestScreenContext;
  target?: RequestTarget;
  /** O pedido veio com `fallback:`: o despacho nao pergunta ao JEV e o entrega direto ao Hermes. */
  forceFallback?: boolean;
  /** O primeiro pedido da sessao; ausente quando este e o primeiro. */
  sessionId?: string;
  /** So na conversa local (ADR 0032): o id da sessao do Claude Code, a chave do relato do desktop. */
  localSessionId?: string;
  /** So na conversa com o Claude Code da assinatura (ADR 0037): a sessao dele, que o turno seguinte retoma. */
  claudeSessionId?: string;
  /**
   * O provedor, o modelo e o esforco que o usuario escolheu: quem responde na rota `model` e quem roda os agentes
   * dos passos na rota `steps`. Ausente quando o pedido nao levou escolha (vale o modelo do servidor).
   */
  model?: ModelSelection;
  createdAt: Date;
  updatedAt: Date;
  finishedAt?: Date;
  dispatch?: DispatchRecord;
  failedSteps: FailedStep[];
  errorCode?: RequestErrorCode;
  /** A ultima mensagem do agente. */
  answer?: string;
  answerThought?: string;
  /** O rastro gravado quando o pedido terminou (rota do Hermes). */
  trace?: AgentTraceDto;
  /** So na execucao agendada: ela pode ter agido por fora do registro dela (ADR 0036); ver `setMayHaveActed`. */
  mayHaveActed?: boolean;
  /** So na execucao agendada: a tarefa agendada de que ela e uma execucao, dona da sessao do pi (ADR 0038). */
  scheduledTaskId?: string;
  /** So na execucao agendada: o perfil de agente que a executa direto, sem o JEV (ADR 0038); ausente, o despacho de sempre. */
  profile?: AgentProfileName;
}

/** A entidade da tela de detalhe: o id e o retrato completo que o agente de edicao recebe. */
export interface EditTarget {
  entityType: RequestEditEntityType;
  id: string;
  snapshot: Record<string, unknown>;
}

/** O insumo de um passo: o que o despacho entrega a ele alem do pedido. */
export interface StepInput {
  /** Edicao pela tela de detalhe: o unico alvo permitido. Quando existe, nao ha candidatos nem consulta. */
  target?: EditTarget;
  candidates?: EditCandidate[];
}

/** O que o modelo pensou numa chamada do passo, para a aba "Processo" conferir. */
export interface StepThought {
  text: string;
  /** ISO 8601: quando a chamada voltou. */
  at: string;
  model?: string;
}

/** O que o agente de perfil (pi) fez no passo alem de pensar: uma ferramenta que terminou, ou o historico resumido. */
export type StepEvent =
  | { type: "tool"; tool: string; failed: boolean; at: string }
  | { type: "compaction"; at: string };

import type { TokenUsage } from "../agent/gateways/structured-completion.gateway";

export interface StepRecord {
  id: string;
  requestId: string;
  agent: RequestAgent;
  /** O rotulo predefinido do passo. */
  label: string;
  expected: Expected;
  status: StepStatus;
  errorCode?: string;
  input?: StepInput;
  result?: RequestQueryResult;
  startedAt?: Date;
  finishedAt?: Date;
  /** Quanto cada etapa do passo levou, em ms. */
  timings?: Record<string, number>;
  /** Um por chamada ao modelo que trouxe raciocinio, na ordem em que voltaram. */
  thoughts?: StepThought[];
  /** As ferramentas que o agente de perfil usou e as compactacoes do historico, na ordem em que aconteceram. */
  events?: StepEvent[];
  /** A soma dos tokens de todas as chamadas ao modelo do passo. */
  usage?: TokenUsage;
  /** A resposta em texto do agente de perfil (pi): vira a mensagem do turno quando o pedido fecha. */
  answer?: string;
}

/** Uma tarefa ou artefato que o pedido tocou: a relacao que parte do passo (ou do proprio pedido, na voz). */
export interface RequestEntityRecord {
  requestId: string;
  kind: EntityKind;
  id: string;
  /** A tarefa de agente de onde a relacao parte. */
  stepId: string;
  operation: "create" | "update" | "delete";
  summary: EntitySummary;
  finalized: boolean;
  links: LinkRecord[];
}

/**
 * Que turno de que pedido: o id do pedido e, numa conversa, o `turnId` do turno. O `RequestRecord` de `find` ja serve
 * (o `turnId` vai junto); fora de uma conversa, `{ id }` basta e vale o pedido todo.
 */
export type TurnRef = Pick<RequestRecord, "id" | "turnId">;

/** Um turno da conversa lido do banco. */
export interface RequestTurn {
  /** O registro no estado do turno: `status`, `prompt`, `answer`, `trace`, `errorCode`... sao dele. */
  record: RequestRecord;
  steps: StepRecord[];
  entities: RequestEntityRecord[];
}

/** Um turno anterior da conversa: o que a pessoa disse e o que o agente respondeu. */
export interface PriorTurn {
  prompt: string;
  answer: string;
}

export interface NewStep {
  id: string;
  agent: RequestAgent;
  expected: Expected;
  input?: StepInput;
}

export interface NewEntity {
  kind: EntityKind;
  id: string;
  operation: "create" | "update" | "delete";
}

export interface NewRequest {
  userId: string;
  /**
   * `chat`: a mensagem e um turno da conversa do assistente. Sem `sessionId` (ou com um que nao e uma conversa) nasce a
   * conversa; com o id de uma conversa do usuario, acrescenta o turno a ela. Padrao: `request`.
   */
  kind?: "request" | "chat";
  route: Exclude<RequestRoute, "food">;
  /** O que o usuario escreveu ou falou. */
  text: string;
  context?: RequestScreenContext;
  target?: RequestTarget;
  forceFallback?: boolean;
  /** O primeiro pedido da sessao que este continua; numa conversa, o id dela. */
  sessionId?: string;
  /** Estavel por mensagem: reenviar o mesmo id devolve o pedido ja aceito. Numa conversa, e o `turnId`. */
  clientMessageId?: string;
  /** O provedor, o modelo e o esforco que o usuario escolheu para o pedido, em qualquer rota que use modelo. Numa conversa, o do primeiro turno vale para todos. */
  model?: ModelSelection;
  /** O projeto escolhido para o pedido. Vale sobre o da sessao e sobre o da tarefa alvo; precisa ser do usuario. */
  projectId?: string;
  /** O job que comeca a executar o pedido. */
  job: RequestJobKind;
}

/**
 * Persistencia do pedido (ADR 0013): o pedido e cada passo sao tarefas de agente, o que se acrescenta a eles sao
 * entradas e o que um passo tocou sao relacoes partindo dele. Os metodos que recebem `tx` rodam na transacao do
 * escritor em lote (`EntityBatch.afterWrite`): o passo concluido e a finalizacao enfileirada existem se e somente
 * se as entidades existem.
 */
export interface RequestStore {
  /**
   * Grava o pedido, a mensagem do usuario e o job que o executa, numa transacao so. Numa conversa, `requestId` e o da
   * conversa (o mesmo em toda mensagem) e `turnId` o da mensagem; o job so entra se nenhum outro turno da conversa
   * esta aberto: senao o turno espera, e o job entra quando o anterior termina.
   */
  start(input: NewRequest): Promise<{ requestId: string; turnId?: string; created: boolean }>;
  /** Um pedido, nunca um passo. Numa conversa, o turno em andamento (o mais antigo aberto) ou, sem nenhum, o ultimo. */
  find(id: string): Promise<RequestRecord | undefined>;
  /** Os pedidos do usuario, do mais novo para o mais antigo. Passos nao entram; uma conversa vem como o turno de `find`. */
  list(userId: string, limit: number): Promise<RequestRecord[]>;
  /**
   * Os turnos de uma conversa, do mais antigo para o mais novo, cada um com o registro (o do turno, no estado dele), os
   * passos e o que os passos tocaram. Vazio para o pedido que nao e uma conversa.
   */
  turns(requestId: string): Promise<RequestTurn[]>;
  /**
   * O que veio antes do turno de `request`: as mensagens e as respostas dos turnos anteriores da conversa que tiveram
   * resposta, do mais antigo para o mais novo, so os `limit` ultimos. Vazio fora de uma conversa.
   */
  priorTurns(request: TurnRef & Pick<RequestRecord, "userId" | "kind">, limit: number): Promise<PriorTurn[]>;
  /**
   * O turno anterior ao de `request` terminou com `dispatch.awaitsReply`. Le so as marcas dos turnos: e perguntado a cada
   * mensagem. `false` fora de uma conversa.
   */
  previousTurnAwaitsReply(request: TurnRef): Promise<boolean>;
  /**
   * Entrega o proximo turno aberto da conversa, se ela esta parada (o turno anterior terminou): reabre a tarefa com o
   * status inicial da rota dele e enfileira o job. `finish` faz isto na propria transacao; quem cancela um turno chama
   * depois de cancelar os jobs vivos, para o job novo nao ser cancelado junto. Nada acontece se a conversa tem um
   * turno em andamento ou nenhum esperando.
   */
  startNextTurn(requestId: string): Promise<void>;
  /**
   * Passa a conversa para outro projeto do usuario (a conversa nasce no `diario`; so a pessoa muda, pedindo no chat).
   * So a tarefa `chat` do usuario; `false` quando ela nao existe ou nao e dele.
   */
  setProject(requestId: string, userId: string, project: ProjectRef): Promise<boolean>;
  /**
   * Grava a escolha da conversa para os proximos turnos (Revisada, Guardada ou os dois desligados; ver `ReviewChoice`):
   * as flags `skipReview` e `bookmarked` e, com a conversa ja num status final, a situacao `choice` na mesma gravacao
   * (com um turno em andamento so a escolha muda: o fim do turno grava a situacao). So a tarefa `chat` do usuario;
   * `undefined` quando ela nao existe ou nao e dele.
   */
  setReviewChoice(requestId: string, userId: string, choice: ReviewChoice): Promise<{ skipReview: boolean; bookmarked: boolean; situation?: Situation } | undefined>;
  /**
   * A sessao do chat: o primeiro pedido e as continuacoes, do mais antigo para o mais novo, so os `limit` mais
   * recentes. O modo modelo recebe as trocas anteriores daqui (ADR 0019).
   */
  sessionTurns(userId: string, sessionId: string, limit: number): Promise<RequestRecord[]>;
  /** Os passos do pedido; numa conversa, os do turno dado (`turnId`) ou, sem ele, os do turno de `find`. */
  steps(request: TurnRef): Promise<StepRecord[]>;
  /** O que os passos tocaram; numa conversa, so os do turno, como em `steps`. */
  entities(request: TurnRef): Promise<RequestEntityRecord[]>;
  /** O worker pegou o job do pedido que nao se desdobra em passos (Hermes, modo modelo, voz, alimento): `queued` vira `starting`. Com `turnId` na referencia (numa conversa), so se ele e o turno em andamento. */
  markStarting(request: TurnRef): Promise<void>;
  /** O worker fez a primeira chamada ao executor: `queued` ou `starting` viram `running`. Quem ja esta `running` continua. */
  markRunning(request: TurnRef): Promise<void>;
  /**
   * Marca (ou desmarca) a execucao agendada que pode ter agido por fora do registro dela: o turno saiu para o Hermes,
   * ou o modo modelo vai rodar uma ferramenta que grava. A marcada nao e tentada de novo (ADR 0036).
   */
  setMayHaveActed(requestId: string, mayHaveActed: boolean): Promise<void>;
  /**
   * Cria os passos e enfileira todos os jobs de uma vez; o pedido passa a `running` e a rota `steps` (o modo modelo
   * entrega o turno ao agente geral por aqui).
   */
  beginSteps(request: TurnRef, steps: readonly NewStep[], dispatch?: DispatchRecord): Promise<void>;
  /**
   * O servidor responde ele mesmo, sem passo: grava o despacho e encerra o turno como `completed` com a mensagem, numa
   * transacao so. Uma queda antes dela deixa o pedido como estava, para o job tentar de novo; nunca em `running` sem
   * ninguem para fecha-lo.
   */
  answer(request: TurnRef, dispatch: DispatchRecord, message: string): Promise<void>;
  markStepRunning(stepId: string): Promise<void>;
  /** Acrescenta ao passo o que o modelo pensou numa chamada. Vale assim que a chamada volta, com o passo em curso. */
  recordThought(stepId: string, thought: StepThought): Promise<void>;
  /** Uma ferramenta que o agente de perfil terminou de usar, ou uma compactacao do historico, para a aba "Processo". */
  recordStepEvent(stepId: string, event: StepEvent): Promise<void>;
  /** Soma ao passo os tokens de uma chamada ao modelo. */
  recordUsage(stepId: string, usage: TokenUsage): Promise<void>;
  /** A resposta em texto de um agente de perfil, para o turno mostrar quando o pedido fechar. */
  recordStepAnswer(stepId: string, text: string): Promise<void>;
  recordStepSuccess(tx: unknown, input: {
    requestId: string;
    stepId: string;
    entities: readonly NewEntity[];
    timings: Record<string, number>;
  }): Promise<void>;
  /**
   * Liga ao passo o que um lote gravou, na transacao do lote (`EntityBatch.afterWrite`), sem encerra-lo: o agente com
   * ferramentas grava mais de um lote por passo e o passo termina uma vez so, com `recordStepSuccess`.
   */
  recordStepEntities(tx: unknown, input: { requestId: string; stepId: string; entities: readonly NewEntity[] }): Promise<void>;
  /** O passo de consulta terminou: resultado guardado, passo concluido e finalizacao enfileirada, juntos. */
  recordQueryResult(input: { requestId: string; stepId: string; result: RequestQueryResult; timings: Record<string, number> }): Promise<void>;
  failStep(input: { requestId: string; stepId: string; errorCode: string; timings?: Record<string, number> }): Promise<void>;
  /** Marca a entidade como finalizada e guarda as ligacoes aplicadas. `tx` ausente abre a propria. */
  markFinalized(
    tx: unknown | undefined,
    entity: Pick<RequestEntityRecord, "kind" | "id" | "stepId">,
    links: readonly LinkRecord[],
  ): Promise<void>;
  /**
   * Encerra o pedido se a tabela de transicoes deixa (`agentStatusesBefore`): `completed` e `interrupted` so de
   * `running`; `failed` de qualquer status aberto. Um pedido final nao reabre e nada acontece com ele.
   */
  finish(requestId: string, status: "completed" | "failed" | "interrupted", outcome: RequestOutcome): Promise<void>;
  /**
   * O pedido e uma tarefa de agente, ou caiu no fallback: passa para a rota do Hermes (`preparing` vira `queued`),
   * guarda o que o despacho escolheu e o job do Hermes entra na fila, na mesma transacao. Nada acontece se o pedido
   * nao esta mais `preparing`.
   */
  handToHermes(request: TurnRef, dispatch: DispatchRecord): Promise<void>;
  /**
   * O pedido e de configuracao e passa para a rota do modo modelo (`preparing` vira `queued`): guarda o que o JEV
   * escolheu e o modelo que vai responder, e o turno do modelo entra na fila, na mesma transacao. Nada acontece se
   * o pedido nao esta mais `preparing`.
   */
  handToModel(request: TurnRef, dispatch: DispatchRecord, model: ModelSelection): Promise<void>;
  /** A fala virou uma tarefa de pessoa: a relacao do pedido com ela e o pedido concluido, na transacao da tarefa. */
  completeVoice(tx: unknown, input: { requestId: string; taskId: string }): Promise<void>;
  /**
   * Troca o nome da tarefa de `from` para `to`, so se ela ainda se chama `from` (um nome que a pessoa deu nesse meio
   * tempo nao e sobrescrito). Devolve se trocou. O fim do primeiro turno de uma conversa (`finish`) enfileira o job
   * do titulo (`REQUEST_JOBS.chatTitle`, payload `ChatTitlePayload`); ele termina aqui.
   */
  retitle(requestId: string, from: string, to: string): Promise<boolean>;
  /** Guarda na conversa a sessao do Claude Code que respondeu (ADR 0037): o turno seguinte a retoma. */
  setClaudeSession(requestId: string, sessionId: string): Promise<void>;
  /**
   * Cancela o pedido e os passos que nao terminaram: o que estava `running` fica `interrupted`, o resto `cancelled`
   * (o codigo de erro do pedido e `cancelled` nos dois casos). Devolve as tarefas cujos jobs vivos precisam ser
   * cancelados; vazio quando o pedido ja tinha terminado. Numa conversa, so o turno em andamento e cancelado: os que
   * esperam atras dele seguem, entregues por `startNextTurn`.
   */
  cancel(requestId: string): Promise<string[]>;
}
