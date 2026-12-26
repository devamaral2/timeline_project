import { SCHEDULED_RUN_MAX_ATTEMPTS } from "@repo/contracts";
import { GENERAL_AGENT_INSTRUCTIONS } from "../general-agent/general-agent";

/** Os prompts em `.ts`: o build do worker e `tsc` puro e nao copia `.md` para o `dist`. */

export interface ScheduledRunContext {
  /** O instante em que a execucao foi aceita: "agora" para o agente, estavel numa retomada. */
  now: Date;
  /** O fuso da tarefa (nome IANA): a data e a hora por extenso saem nele. */
  timeZone: string;
  trigger: "schedule" | "retry" | "manual";
  attempt: number;
  /** O instante marcado que motivou a execucao; nulo no "Executar agora". */
  scheduledFor: Date | null;
  /** A frase de cada chave que o servico recusou: a execucao segue sem as ferramentas dele. */
  refusedKeys?: readonly string[];
}

const TRIGGER_TEXT = {
  schedule: "it came due on its schedule",
  retry: "it is a new attempt after the previous run failed",
  manual: "the user asked to run it now",
} as const;

function wallClock(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone, dateStyle: "full", timeStyle: "short" }).format(now);
}

/**
 * O prompt de sistema da execucao agendada: o perfil do agente geral mais o que a execucao e (automatica, sem ninguem para
 * responder) e o instante de agora. A instrucao da tarefa vai como a mensagem do usuario e o nome dela como conteudo, nao aqui.
 */
export function scheduledRunInstructions(context: ScheduledRunContext): string {
  return [
    GENERAL_AGENT_INSTRUCTIONS,
    [
      `This is an automated run of a scheduled task: ${TRIGGER_TEXT[context.trigger]} (attempt ${context.attempt} of ${SCHEDULED_RUN_MAX_ATTEMPTS}). The name of the task comes before the instruction, marked as content.`,
      "Nobody is watching it and nobody can answer: do not ask questions. Do the instruction with the tools you have, and finish by saying in a sentence or two what you did, or what was missing and why you could not do it.",
      "You cannot create, change or run scheduled tasks.",
    ].join(" "),
    `Now: ${wallClock(context.now, context.timeZone)} (${context.now.toISOString()}), time zone ${context.timeZone}.` +
      (context.scheduledFor ? ` It was scheduled for ${context.scheduledFor.toISOString()}.` : ""),
    ...(context.refusedKeys?.length
      ? [`You do not have the tools of these services in this run. Do what does not depend on them, and tell the owner at the end, in their language:\n${context.refusedKeys.map((message) => `- ${message}`).join("\n")}`]
      : []),
  ].join("\n\n");
}
