import { KINDS_WITHOUT_SITUATION, type RequestRoute } from "@repo/contracts";
import type { AgentTaskKind, AgentTaskStatus, Situation } from "./sets";

/**
 * Os quatro grupos de status de agente. E aqui, e so aqui, que se decide se um pedido ou um passo
 * esta aberto, em andamento, terminou ou terminou bem. Quem pergunta usa os predicados; quem monta SQL
 * usa as listas. So onde a API grava um status especifico sobra o literal.
 */

/** Ainda nao terminou: pode ser cancelado e ainda vai mudar. */
export const OPEN_AGENT_STATUSES = ["preparing", "queued", "starting", "running", "waiting", "awaiting_transcription"] as const satisfies readonly AgentTaskStatus[];
/** Aberto e com trabalho a fazer ou em curso, fora a espera da pessoa; esperar a transcricao e trabalho em curso fora daqui. */
export const IN_PROGRESS_AGENT_STATUSES = ["preparing", "queued", "starting", "running", "awaiting_transcription"] as const satisfies readonly AgentTaskStatus[];
/** Terminou, de qualquer jeito. */
export const FINAL_AGENT_STATUSES = ["completed", "interrupted", "failed", "cancelled", "rolled_back"] as const satisfies readonly AgentTaskStatus[];
/** Terminou bem. */
export const SUCCESS_AGENT_STATUSES = ["completed"] as const satisfies readonly AgentTaskStatus[];
/** A execucao parou no meio: pode haver trabalho pela metade. */
export const INTERRUPTED_AGENT_STATUSES = ["interrupted"] as const satisfies readonly AgentTaskStatus[];
/** O usuario cancelou o pedido antes de ele trabalhar. */
export const CANCELLED_AGENT_STATUSES = ["cancelled"] as const satisfies readonly AgentTaskStatus[];

function isIn(group: readonly string[], status: string | null | undefined): boolean {
  return status != null && group.includes(status);
}

export function isOpenAgentStatus(status: string | null | undefined): boolean {
  return isIn(OPEN_AGENT_STATUSES, status);
}

export function isInProgressAgentStatus(status: string | null | undefined): boolean {
  return isIn(IN_PROGRESS_AGENT_STATUSES, status);
}

export function isFinalAgentStatus(status: string | null | undefined): boolean {
  return isIn(FINAL_AGENT_STATUSES, status);
}

export function isSuccessAgentStatus(status: string | null | undefined): boolean {
  return isIn(SUCCESS_AGENT_STATUSES, status);
}

export function isInterruptedAgentStatus(status: string | null | undefined): boolean {
  return isIn(INTERRUPTED_AGENT_STATUSES, status);
}

export function isCancelledAgentStatus(status: string | null | undefined): boolean {
  return isIn(CANCELLED_AGENT_STATUSES, status);
}

/** O que um worker de turno (Hermes, modelo, voz, alimento) aceita: uma nova tentativa acha o pedido onde a anterior parou. */
export const TURN_AGENT_STATUSES = ["queued", "starting", "running"] as const satisfies readonly AgentTaskStatus[];

export function isTurnAgentStatus(status: string | null | undefined): boolean {
  return isIn(TURN_AGENT_STATUSES, status);
}

/**
 * As transicoes aceitas. Um status final so segue para `rolled_back`; `cancelled` e `rolled_back` nao saem de onde estao.
 * Quem grava um status so o faz de onde a tabela deixa chegar a ele (`agentStatusesBefore`).
 */
const TRANSITIONS: Record<AgentTaskStatus, readonly AgentTaskStatus[]> = {
  preparing: ["queued", "running", "failed", "cancelled"],
  queued: ["starting", "running", "failed", "cancelled"],
  starting: ["running", "failed", "cancelled"],
  running: ["waiting", "completed", "failed", "interrupted"],
  waiting: ["running", "failed", "cancelled"],
  awaiting_transcription: ["running", "failed", "cancelled"],
  completed: ["rolled_back"],
  interrupted: ["rolled_back"],
  failed: ["rolled_back"],
  cancelled: [],
  rolled_back: [],
};

export function canTransitionAgentStatus(from: AgentTaskStatus, to: AgentTaskStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Os status de onde se chega a `to`, na ordem do conjunto: e o que o SQL de cada gravacao usa como guarda. */
export function agentStatusesBefore(to: AgentTaskStatus): AgentTaskStatus[] {
  return (Object.keys(TRANSITIONS) as AgentTaskStatus[]).filter((from) => TRANSITIONS[from].includes(to));
}

/**
 * O que o desktop pode relatar de um turno da conversa local (ADR 0032), a partir do status que a API guarda dele. Um
 * turno final esta fechado para sempre: o relato atrasado nao o reabre. De um turno aberto vale a tabela de transicoes, mais
 * o que o relato de uma maquina distante precisa e a tabela nao tem: o Esc num turno que ainda nao comecou ou esta a espera
 * e o processo que morre em qualquer momento (`preparing`, `running` ou `waiting` para `cancelled` ou `interrupted`), e um
 * turno que andou duas etapas entre dois relatos (`preparing` direto a `waiting` ou a um final). O que nao anda para tras:
 * um turno aberto nunca volta a `preparing`.
 */
export function canReportLocalTurn(from: AgentTaskStatus, to: AgentTaskStatus): boolean {
  if (!isOpenAgentStatus(from)) return false;
  if (isFinalAgentStatus(to)) return true;
  return isOpenAgentStatus(to) && to !== "preparing";
}

/**
 * De onde uma conversa (`chat`) volta a andar quando chega uma mensagem nova: do fim de qualquer turno. E a unica
 * volta que a tabela de transicoes nao tem, e so a conversa a faz; `rolled_back` nao reabre.
 */
export const CHAT_REOPENABLE_AGENT_STATUSES = ["completed", "interrupted", "failed", "cancelled"] as const satisfies readonly AgentTaskStatus[];

/** O status com que o turno novo de uma conversa comeca, o mesmo de um pedido novo na rota dele. */
export function startStatusOf(route: RequestRoute): "preparing" | "queued" {
  return route === "steps" ? "preparing" : "queued";
}

/**
 * A politica de parar um pedido ou passo, num lugar so: o que estava `running` deixa `interrupted` (pode haver trabalho
 * pela metade), o que ainda nao comecou deixa `cancelled`. O SQL do SQLite e o store em memoria leem estas constantes.
 */
export const STOPPABLE_RUNNING_STATUS = "running" as const satisfies AgentTaskStatus;
export const STOPPED_FROM_RUNNING = "interrupted" as const satisfies AgentTaskStatus;
export const STOPPED_BEFORE_RUNNING = "cancelled" as const satisfies AgentTaskStatus;

export function stoppedStatusOf(status: AgentTaskStatus): typeof STOPPED_FROM_RUNNING | typeof STOPPED_BEFORE_RUNNING {
  return status === STOPPABLE_RUNNING_STATUS ? STOPPED_FROM_RUNNING : STOPPED_BEFORE_RUNNING;
}

/**
 * A politica de revisao, num lugar so: a gravacao que fecha um pedido, em qualquer status final, deixa nele esta
 * situacao. O check do banco vale so num sentido (uma tarefa final pode ficar sem situacao), para que mudar a
 * politica depois nao peca migration.
 */
export const REVIEW_SITUATION_ON_CLOSE = "to_review" as const satisfies Situation;

/**
 * Quem nunca tem situacao (o passo, a tarefa e a execucao agendadas) e quem a aceita (um pedido de agente num status final): a regra
 * mora nos contratos, onde o esquema do cartao e a gaveta de execucao do web a alcancam.
 */
/**
 * A conversa de chat nasce com "Pular revisao" ligada (ADR 0026): o turno que termina bem deixa a situacao `reviewed`, e
 * a conversa vai para Finalizadas. Desligada, o turno deixa `to_review`, como todo outro pedido. So o fim com sucesso
 * pula a revisao: um turno que falhou, foi interrompido ou cancelado fica para revisar mesmo com a opcao ligada, para
 * uma falha nunca sumir da vista.
 */
export const REVIEW_SITUATION_WHEN_SKIPPED = "reviewed" as const satisfies Situation;

/** A tarefa de agente que e uma conversa do assistente (ADR 0026). A unica comparacao com o literal `"chat"` no TypeScript. */
export function isChatKind(kind: string | undefined): kind is "chat" {
  return kind === "chat";
}

/** A tarefa agendada, que guarda o agendamento (ADR 0036). */
export function isScheduledTaskKind(kind: string | undefined): kind is "cron" {
  return kind === "cron";
}

/** Uma execucao da tarefa agendada, subtarefa dela (ADR 0036). */
export function isScheduledRunKind(kind: string | undefined): kind is "cron_run" {
  return kind === "cron_run";
}

/** A situacao que a conversa de chat guardada deixa em todo fim de turno (ADR 0026): guardada continua guardada. */
export const REVIEW_SITUATION_WHEN_BOOKMARKED = "bookmarked" as const satisfies Situation;

/**
 * A escolha da conversa de chat para os proximos turnos, uma de tres (os icones Revisada e Guardada embaixo da ultima
 * resposta): `reviewed` (Revisada ligada, o padrao), `bookmarked` (Guardada ligada) ou `to_review` (os dois desligados).
 * Ligar um desliga o outro. Mora nos dados da conversa como duas flags: `skipReview` (a chave "Pular revisao" que ja
 * existia) e `bookmarked`; `reviewFlagsOf` e `reviewChoiceOf` convertem, e quem grava uma escolha grava as duas.
 */
export type ReviewChoice = Situation;

export function reviewFlagsOf(choice: ReviewChoice): { skipReview: boolean; bookmarked: boolean } {
  return { skipReview: choice === "reviewed", bookmarked: choice === "bookmarked" };
}

/** `skipReview` ausente vale ligado (conversa anterior a opcao); Guardada ligada vence as duas flags ligadas. */
export function reviewChoiceOf(flags: { skipReview?: boolean; bookmarked?: boolean }): ReviewChoice {
  if (flags.bookmarked === true) return REVIEW_SITUATION_WHEN_BOOKMARKED;
  return flags.skipReview !== false ? REVIEW_SITUATION_WHEN_SKIPPED : REVIEW_SITUATION_ON_CLOSE;
}

/**
 * A situacao que o fechamento de um pedido deixa nele, no status final `status`: nenhuma nos tipos que nunca tem (passo,
 * agendada, conteudo guardado). Na conversa de chat vale a escolha dela: Guardada ligada fecha `bookmarked` em qualquer
 * fim (a guardada continua guardada, ate a que falhou); so o fim com sucesso (`completed`) pula a revisao, com
 * `skipReview` ausente valendo ligado; qualquer outro fim deixa `to_review`, como todo outro pedido.
 *
 * A mesma regra existe em SQL, para o fechamento gravar tudo num comando so: `onCloseSituation`
 * (`infrastructure/persistence/requests/agent-status-sql.ts`). Mudou aqui, muda la; o teste
 * `agent-status-sql.integration.test.ts` prova que as duas concordam em todo tipo, em todo status final e nas
 * combinacoes das flags.
 */
export function situationOnClose(kind: AgentTaskKind, status: AgentTaskStatus, skipReview?: boolean, bookmarked?: boolean): Situation | undefined {
  if ((KINDS_WITHOUT_SITUATION as readonly string[]).includes(kind)) return undefined;
  if (!isChatKind(kind)) return REVIEW_SITUATION_ON_CLOSE;
  if (bookmarked === true) return REVIEW_SITUATION_WHEN_BOOKMARKED;
  return isSuccessAgentStatus(status) && skipReview !== false ? REVIEW_SITUATION_WHEN_SKIPPED : REVIEW_SITUATION_ON_CLOSE;
}

export { acceptsSituation, KINDS_WITHOUT_SITUATION } from "@repo/contracts";
