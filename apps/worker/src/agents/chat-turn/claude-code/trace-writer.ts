import { sanitizeEntries, sanitizeForRecord } from "@repo/sanitizer";
import { LeaseLostError, RunCancelledError } from "@repo/agents";
import type { AgentsStore, JobFence } from "@repo/agents/store";

/**
 * A conversa do Claude Code no log da execucao: o que o `runAgent` do pi grava sozinho (`message`, `tool.started`,
 * `tool.finished`) e que o contexto do turno nao deixa um provedor escrever (`TurnUpdates` so aceita o vocabulario do
 * produto). O Claude Code faz o proprio laco, entao quem o conduz grava o rastro aqui, com a posse do job conferida em cada
 * escrita: um worker que perdeu o lease recebe `LeaseLostError` e nada e gravado.
 *
 * O fence nao sai do `TurnContext` (e de proposito); aqui ele e lido do job da execucao, uma vez, no comeco do turno, e so
 * vale se o job ainda e do worker (`running`, sem o signal abortado). Um lease que vence depois muda o fencing token e as
 * escritas seguintes sao recusadas. A lacuna e do contrato do contexto (S09a): um escritor de rastro para provedores com
 * laco proprio deveria sair dele.
 */

/** O teto, em caracteres, da entrada de uma ferramenta no log: o resto fica no que a ferramenta fez, nao no log. */
const MAX_ARGS_CHARS = 4_000;

export interface TraceWriter {
  /** Uma mensagem do assistente, no formato do pi (a leitura da API a reduz a papel, texto e chamadas). */
  assistantMessage(input: { text: string; toolCalls: readonly { id: string; name: string }[]; model: string }): Promise<void>;
  toolStarted(input: { id: string; name: string; args: unknown }): Promise<void>;
  toolFinished(input: { id: string; name: string; isError: boolean }): Promise<void>;
}

/** A posse do job da execucao, lida do banco. Sem ela (job que nao e mais deste worker) o turno nao comeca. */
export async function readFence(store: AgentsStore, runId: string, signal: AbortSignal): Promise<JobFence> {
  if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new RunCancelledError();
  const job = await store.jobs.forRun(runId);
  if (job?.status !== "running") throw new LeaseLostError(job?.id ?? runId);
  return { jobId: job.id, fencingToken: job.fencingToken };
}

/** Uma entrada longa demais (um arquivo inteiro que o Claude escreveu, por exemplo) vira o comeco dela: o log vai ao cliente. */
function boundedArgs(args: unknown): unknown {
  if (args === undefined) return undefined;
  let text: string;
  try {
    text = JSON.stringify(args) ?? "";
  } catch {
    return { truncated: String(args).slice(0, MAX_ARGS_CHARS) };
  }
  return text.length <= MAX_ARGS_CHARS ? args : { truncated: text.slice(0, MAX_ARGS_CHARS) };
}

export function createTraceWriter(store: AgentsStore, runId: string, fence: JobFence, now: () => Date = () => new Date()): TraceWriter {
  const append = (type: string, payload: unknown) => store.log.append(runId, sanitizeEntries([{ type, payload }]), fence).then(() => undefined);
  return {
    assistantMessage({ text, toolCalls, model }) {
      return append("message", {
        message: {
          role: "assistant",
          content: [
            ...(text ? [{ type: "text", text }] : []),
            ...toolCalls.map((call) => ({ type: "toolCall", id: call.id, name: call.name, arguments: {} })),
          ],
          provider: "claude_code",
          model,
          stopReason: toolCalls.length > 0 ? "toolUse" : "stop",
          timestamp: now().getTime(),
        },
      });
    },
    toolStarted({ id, name, args }) {
      // Antes do corte: um segredo partido por ele nao seria mais reconhecido.
      const bounded = boundedArgs(args === undefined ? undefined : sanitizeForRecord(args));
      return append("tool.started", { toolCallId: id, name, ...(bounded === undefined ? {} : { args: bounded }) });
    },
    toolFinished({ id, name, isError }) {
      return append("tool.finished", { toolCallId: id, name, isError });
    },
  };
}
