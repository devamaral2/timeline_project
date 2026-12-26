import type { SanitizedEntry } from "@repo/sanitizer";
import type { ScheduleOrigin } from "./origin";
import type { ConversationKind, JobStatus, RunStatus, ThreadKind, ThreadSituation } from "./tables";

export type { ConversationKind, JobStatus, RunStatus, ThreadKind, ThreadSituation };

export interface Agent {
  id: string;
  userId: string;
  name: string;
  /** Livre: modelo, instrucoes e capabilities, lidos por quem monta o agente. */
  config: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentRun {
  id: string;
  userId: string;
  agentId: string | null;
  kind: string;
  /** O projeto do dominio, sem chave estrangeira: ele mora em outro banco. */
  projectId: string | null;
  status: RunStatus;
  /** O estado fino dentro do status (`preparing`, `waiting`, `interrupted`, ...): texto livre, nulo ate alguem o dizer. */
  phase: string | null;
  /** A conversa a que a execucao e um turno, ou nulo. */
  conversationId: string | null;
  /** A thread a que a execucao pertence: sempre uma (a conversa do turno, a rotina, a que a causou ou a propria). */
  threadId: string;
  /** A identidade que quem relata de fora escolheu: unica por usuario e tipo. */
  externalKey: string | null;
  /** A entrada da execucao: livre. */
  payload: unknown;
  /** Metadados que a tela precisa e nao sao a entrada (tipo, titulo...): um objeto livre. */
  meta: Record<string, unknown>;
  result: unknown;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** Uma linha do log da execucao: so cresce, e `payload` e livre, tipado por `type`. */
export interface AgentRunEvent {
  runId: string;
  seq: number;
  type: string;
  payload: unknown;
  createdAt: Date;
}

/** `AgentRunEvent` com o nome neutro de quem esta fora deste pacote (ver `AgentsStore.log`). */
export type RunLogEntry = AgentRunEvent;

/** A linha que o log aceita: a carga passou pelo sanitizador (`sanitizeEntry` de `@repo/sanitizer`); crua, nao compila. */
export type NewRunEvent = SanitizedEntry;

export interface AgentJob {
  id: string;
  runId: string;
  userId: string;
  kind: string;
  payload: unknown;
  dedupeKey: string | null;
  concurrencyKey: string | null;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  /** Quantas vezes o job voltou a fila por infraestrutura (desligamento, lease vencido); nao gasta `attempts`. */
  interruptions: number;
  /** Acima disto o job falha com "Too many interruptions". */
  maxInterruptions: number;
  /** Cresce a cada claim; toda escrita da execucao o confere. */
  fencingToken: number;
  leaseUntil: Date | null;
  availableAt: Date;
  cancelRequested: boolean;
  /** Do proprio sistema: fora do teto de execucoes abertas (`MAX_OPEN_RUNS_PER_USER`). */
  systemOwned: boolean;
  /** Quando um worker o pegou pela ultima vez: a vez de cada pessoa na fila sai daqui. */
  claimedAt: Date | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

/** A prova de que o worker ainda e o dono do job: o numero que o claim lhe deu. */
export interface JobFence {
  jobId: string;
  fencingToken: number;
}

export interface AgentConversation {
  id: string;
  userId: string;
  kind: ConversationKind;
  title: string | null;
  /** O projeto logico do dominio. */
  projectId: string | null;
  /** A identidade escolhida por quem relata de fora (o `sessionId` local): unica por usuario e tipo. */
  externalKey: string | null;
  /** Modo, escolha de revisao e o que mais a conversa guarda: um objeto livre. */
  meta: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

/** Um pedaco do log de um fluxo de bytes: o deslocamento e o tamanho sao do arquivo de origem. */
export interface LogChunk {
  offset: number;
  bytes: number;
  text: string;
  receivedAt: Date;
}

export interface AgentSchedule {
  agentId: string;
  userId: string;
  projectId: string | null;
  /** O agendamento, como o `@repo/timeline` o entende: livre para este pacote. */
  schedule: unknown;
  /** O proximo instante devido; nulo quando nao ha mais. */
  nextRunAt: Date | null;
  enabled: boolean;
  /** A nova tentativa pendente da execucao que falhou: quando, e qual tentativa sera. */
  retryAt: Date | null;
  attempt: number;
  lastRunId: string | null;
  lastRunAt: Date | null;
  meta: Record<string, unknown>;
  /** De onde veio o nome e a instrucao (ADR 0082); a execucao de uma `tool` nasce `tool`. */
  origin: ScheduleOrigin;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A thread (ADR 0045): o fio a que toda execucao pertence. O status que ela mostra e o da ultima execucao (`ThreadSummary`),
 * nunca uma copia. `situation` e a decisao da pessoa (a linha antiga sem ela sai como `awaiting_review`); o projeto e logico e
 * so as linhas antigas o trazem nulo (a API resolve o padrao ao ler).
 */
export interface AgentThread {
  id: string;
  userId: string;
  kind: ThreadKind;
  title: string | null;
  projectId: string | null;
  situation: ThreadSituation;
  /** O agente da rotina, quando a thread e a tarefa agendada dele. */
  routineAgentId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * O agendamento que ainda vale numa thread de tarefa agendada: a rotina que dispara ou a de uma vez que ainda nao terminou.
 * Nao existe para a thread comum, para a de uma vez que ja rodou e acabou, nem para a rotina cancelada (ADR 0045).
 */
export interface ThreadSchedule {
  /** O nome do agente da tarefa. */
  agentName: string;
  /** A instrucao para a IA (`agents.config.instruction`); vazia quando o agente nao a tem. */
  instruction: string;
  /** O agendamento, como o `@repo/timeline` o entende (o `Schedule` dos contratos). */
  schedule: unknown;
  /** O proximo instante devido; nulo: nenhum (a de uma vez ja disparada e ainda rodando, ou a que espera a ativacao). */
  nextRunAt: Date | null;
  /** A que um agente criou ou editou e a pessoa ainda nao ativou (ADR 0081). */
  awaitingActivation: boolean;
}

/** A thread com o que a lista mostra: a ultima execucao, quantas ha e o instante da ultima atividade. */
export interface ThreadSummary {
  thread: AgentThread;
  /** O agendamento que ainda vale; `null` na thread que nao e (mais) uma tarefa agendada em pe. */
  schedule: ThreadSchedule | null;
  lastRun: AgentRun | null;
  runCount: number;
  /** A atividade mais recente (a thread ou qualquer execucao dela): por ele a lista ordena. */
  lastActivityAt: Date;
}
