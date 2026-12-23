import type { LocalResponderDto } from "../tasks/local-chat-report";
import type { Schedule, ScheduleMode } from "../tasks/schedule";
import type { AgentRunDto, AgentRunStatus } from "./agent-run.dto";

/** De onde a thread vem: a conversa de chat, a sessao local do desktop, a execucao avulsa ou a rotina (tarefa agendada). */
export type ThreadKind = "chat" | "local" | "run" | "routine";

/**
 * A situacao da thread (ADR 0045): so estas quatro, e toda thread tem uma. `awaiting_review`: Aguardando revisao (onde toda
 * thread nasce). `reserved`: Reservadas (guardadas para ver depois; tambem a tarefa agendada de uma vez que ainda nao
 * disparou). `routines`: Rotinas (as tarefas agendadas recorrentes; o servidor a poe e a pessoa nao a escolhe).
 * `finished`: Finalizadas (nao vai rodar de novo e a pessoa nao vai rever; tambem a rotina cancelada).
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

/**
 * O agendamento que ainda vale numa thread de tarefa agendada (ADR 0045). `mode` diz o que ela e: `once` e a agendada de uma
 * vez que ainda nao terminou (a tela mostra "Agendada"); `repeat` e `cron` sao a rotina. Nao ha agendamento (`null` na thread)
 * na thread comum, na agendada de uma vez que ja disparou e acabou (virou thread comum) nem na rotina cancelada.
 */
export interface ThreadScheduleDto {
  mode: ScheduleMode;
  /** O proximo disparo (ISO 8601); `null` quando nao ha (a de uma vez ja disparada e ainda rodando, ou a que espera a ativacao). */
  nextRunAt: string | null;
  /** A tarefa que um agente criou ou editou e a pessoa ainda nao ativou (ADR 0081): nao dispara. */
  awaitingActivation: boolean;
}

/** O agendamento no detalhe: o que a tela da rotina mostra (Agenda, Proximo disparo, Agente) e o que ela edita. */
export interface ThreadScheduleDetailDto extends ThreadScheduleDto {
  /** A regra, no desenho que o `@repo/timeline` le para escrever o texto dela e calcular os horarios. */
  rule: Schedule;
  /** A instrucao para a IA; vazia quando nao ha. */
  description: string;
  /** O nome do agente da tarefa. */
  agentName: string;
}

/** Uma thread: o fio a que toda execucao pertence. `GET /api/threads` devolve uma pagina delas. */
export interface ThreadDto {
  /** Igual ao `requestId` da conversa (de chat ou local); o da execucao avulsa e o da primeira execucao. */
  id: string;
  kind: ThreadKind;
  /** O titulo: o nome da conversa, da rotina ou o pedido da primeira execucao; `null` ate alguem o dar. */
  title: string | null;
  /** Obrigatorio: toda acao de IA tem um projeto (o padrao da pessoa quando o pedido nao nomeou um). */
  projectId: string;
  /** Sempre uma: a thread nasce em `awaiting_review` e a linha antiga sem situacao sai assim. */
  situation: ThreadSituation;
  /**
   * O agendamento que ainda vale; so a tarefa agendada em pe o tem, e enquanto o tem a thread nao muda de situacao (409). Com
   * `mode: "once"` a thread e a agendada de uma vez ("Agendada" na lista); com `repeat` ou `cron`, a rotina.
   */
  schedule: ThreadScheduleDto | null;
  /** So na thread local: o programa da maquina que respondeu e o modelo da ultima execucao. */
  local?: LocalResponderDto;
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
  schedule: ThreadScheduleDetailDto | null;
  runs: AgentRunDto[];
}

/** `GET /api/threads`: uma pagina, da atividade mais recente para a mais antiga. */
export interface ThreadPageDto {
  items: ThreadDto[];
  /** O cursor da proxima pagina; `null` quando nao ha mais. */
  nextCursor: string | null;
}

/**
 * `PUT /api/threads/:threadId/situation`: a thread passa a ter esta situacao (nunca `null`: toda thread tem uma). `routines`
 * nao se escolhe, e a thread de uma tarefa agendada em pe nao muda de situacao (409): a saida e cancelar a rotina.
 */
export interface SetThreadSituationInput {
  situation: Exclude<ThreadSituation, "routines">;
}
