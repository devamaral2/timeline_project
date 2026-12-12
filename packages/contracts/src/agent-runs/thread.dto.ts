import type { AgentRunDto, AgentRunStatus } from "./agent-run.dto";

/** De onde a thread vem: a conversa de chat, a sessao local do desktop, a execucao avulsa ou a rotina (tarefa agendada). */
export type ThreadKind = "chat" | "local" | "run" | "routine";

/**
 * A decisao da pessoa sobre a thread (ADR 0045). `awaiting_review`: Aguardando revisao (a thread destacada no app).
 * `reserved`: Reservados (revisar depois, nao agora). `routines`: Rotinas (as que disparam execucoes em horarios marcados; o
 * servidor a poe nas tarefas agendadas e a pessoa nao a escolhe). `finished`: Finalizadas (nao vai rodar de novo e a pessoa
 * nao vai rever). A thread comum nao tem situacao (`null`).
 */
export type ThreadSituation = "awaiting_review" | "reserved" | "routines" | "finished";

/** A ultima execucao da thread: dela vem o status que a thread mostra. */
export interface ThreadLastRunDto {
  id: string;
  kind: string;
  status: AgentRunStatus;
  /** O estado fino dentro do `status` (`awaiting_transcription`, `interrupted`...); `null` quando nao ha. */
  phase: string | null;
  createdAt: string;
  finishedAt: string | null;
}

/** Uma thread: o fio a que toda execucao pertence. `GET /api/threads` devolve uma pagina delas. */
export interface ThreadDto {
  /** Igual ao `requestId` da conversa de chat e ao `sessionId` da sessao local; o da execucao avulsa e o da primeira execucao. */
  id: string;
  kind: ThreadKind;
  /** O titulo: o nome da conversa, da rotina ou o pedido da primeira execucao; `null` ate alguem o dar. */
  title: string | null;
  /** Obrigatorio: toda acao de IA tem um projeto (o padrao da pessoa quando o pedido nao nomeou um). */
  projectId: string;
  situation: ThreadSituation | null;
  /** O status da ultima execucao; `null` so na rotina que ainda nao disparou. */
  status: AgentRunStatus | null;
  /** A fase da ultima execucao. */
  phase: string | null;
  lastRun: ThreadLastRunDto | null;
  /** Quantas execucoes a thread tem. */
  runCount: number;
  createdAt: string;
  /** A atividade mais recente (da thread ou de qualquer execucao dela): por ele a lista ordena. */
  updatedAt: string;
}

/** `GET /api/threads/:threadId`: a thread com as execucoes dela, da mais antiga para a mais nova (as 200 mais recentes). */
export interface ThreadDetailDto extends ThreadDto {
  runs: AgentRunDto[];
}

/** `GET /api/threads`: uma pagina, da atividade mais recente para a mais antiga. */
export interface ThreadPageDto {
  items: ThreadDto[];
  /** O cursor da proxima pagina; `null` quando nao ha mais. */
  nextCursor: string | null;
}

/** `PUT /api/threads/:threadId/situation`: a thread passa a ter esta situacao; `null` a limpa. `routines` nao se escolhe. */
export interface SetThreadSituationInput {
  situation: Exclude<ThreadSituation, "routines"> | null;
}
