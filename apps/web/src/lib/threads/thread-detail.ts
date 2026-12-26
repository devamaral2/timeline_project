import { type AgentRunDto, agentRunErrorText } from "@repo/contracts";
import { answerText } from "@repo/generative-ui/answer";

/**
 * As regras puras do detalhe da thread (spec 364, ticket 369) que nao sao da lista: o trecho de uma linha de cada execucao.
 * As escolhas da situacao ficam em `thread-groups.ts`, para a lista e o detalhe usarem a mesma. O Android copia estas funcoes
 * (`ThreadDetail.kt`) e confere a copia pela fixture `thread-detail-model`.
 */

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * O trecho de uma linha da execucao no detalhe da thread: a pergunta em que o agente parou, o motivo da falha ou a primeira
 * linha da resposta (`result.text`), sem as telas que o agente desenhou. Vazio nas demais (na fila, rodando, sem resposta registrada).
 */
export function runExcerpt(run: Pick<AgentRunDto, "status" | "error" | "result" | "meta">): string {
  if (run.status === "awaiting_user") return oneLine(run.meta?.askUser?.question ?? "");
  if (run.status === "failed") return oneLine(agentRunErrorText(run.error) ?? run.error ?? "");
  if (run.status !== "succeeded") return "";
  const text = (run.result as { text?: unknown } | null)?.text;
  if (typeof text !== "string") return "";
  return oneLine(answerText(text).split("\n").find((line) => line.trim() !== "") ?? "");
}
