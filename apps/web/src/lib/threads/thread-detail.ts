import type { AgentRunDto, SetThreadSituationInput, ThreadKind, ThreadSituation } from "@repo/contracts";

/**
 * As regras puras do detalhe da thread (spec 364, ticket 369): a situacao no seletor do status da tarefa e a nota de uma
 * linha de cada execucao. O Android copia estas funcoes (`ThreadDetail.kt`) e confere a copia pela fixture `thread-detail-model`.
 */

/** O valor do seletor: as tres situacoes que a pessoa escolhe e "none", a thread sem marcacao. */
export type SituationChoice = Exclude<ThreadSituation, "routines"> | "none";

/** A situacao que o seletor mostra: a rotina em Rotinas (o padrao dela) e a thread sem situacao valem "none". */
export const situationChoiceOf = (situation: ThreadSituation | null): SituationChoice =>
  situation === null || situation === "routines" ? "none" : situation;

/** O que se grava na escolha: "none" limpa (`null`; o servidor devolve a rotina a Rotinas). */
export const situationFromChoice = (choice: SituationChoice): SetThreadSituationInput["situation"] => (choice === "none" ? null : choice);

export interface SituationChoiceOption {
  value: SituationChoice;
  /** O nome na lista de escolha. */
  label: string;
  /** O nome no botao, com a situacao que a thread tem. */
  current: string;
}

/** As escolhas, na ordem da lista. A que limpa se chama "Sem marcação", e "Padrão (Rotinas)" na rotina, que volta ao padrao. */
export function situationChoices(kind: ThreadKind): SituationChoiceOption[] {
  const none = kind === "routine" ? "Padrão (Rotinas)" : "Sem marcação";
  return [
    { value: "awaiting_review", label: "Aguardar revisão", current: "Aguardando revisão" },
    { value: "reserved", label: "Reservar", current: "Reservada" },
    { value: "finished", label: "Finalizar", current: "Finalizada" },
    { value: "none", label: none, current: none },
  ];
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * A nota de uma linha da execucao no detalhe da thread: a pergunta em que o agente parou, o motivo da falha ou a primeira
 * linha da resposta (`result.text`). Vazia nas demais (na fila, rodando, sem resposta registrada).
 */
export function runNote(run: Pick<AgentRunDto, "status" | "error" | "result" | "meta">): string {
  if (run.status === "awaiting_user") return oneLine(run.meta?.askUser?.question ?? "");
  if (run.status === "failed") return oneLine(run.error ?? "");
  if (run.status !== "succeeded") return "";
  const text = (run.result as { text?: unknown } | null)?.text;
  if (typeof text !== "string") return "";
  return oneLine(text.split("\n").find((line) => line.trim() !== "") ?? "");
}
