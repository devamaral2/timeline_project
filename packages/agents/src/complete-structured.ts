import { type SanitizedEntry, sanitizeEntry } from "@repo/sanitizer";
import { z } from "zod";
import { buildUsageUpdatePayload, type UsagePurpose } from "./cache-metrics";
import { CONTENT_RULE } from "@repo/runtime/content-frame";
import { RunCancelledError } from "./errors";
import { thinkingLevelFor, type ModelEffort } from "./model-catalog";
import type { ResolvedModel } from "./builtin-model";
import { loadPi, type Api, type AssistantMessage, type Message, type Model, type StreamFn, type ThinkingLevel, type ToolCall } from "./pi";
import type { JobFence } from "./records";

/** Quanto uma ou mais chamadas gastaram. `costUsd` vem do `calculateCost` do pi com a tarifa do modelo. */
export interface StructuredUsage {
  /** Tokens de entrada que nao vieram do cache. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
}

export type StructuredFailureCode =
  /** O pedido nao cabe na janela de contexto do modelo; repetir nao muda isso. */
  | "overflow"
  /** O modelo nao entregou uma resposta que o schema aceita, nem depois da correcao. */
  | "invalid"
  /** O provedor recusou ou falhou de um jeito que nova tentativa nao resolve (chave, cota, pedido recusado). */
  | "provider"
  /** O orcamento de tempo (`timeoutMs`) acabou antes da resposta. */
  | "timeout";

/** A chamada estruturada falhou; `usage` e o que as chamadas ja feitas gastaram. */
export class StructuredCompletionError extends Error {
  constructor(
    readonly code: StructuredFailureCode,
    message: string,
    readonly usage: StructuredUsage,
    /** Uma nova tentativa de quem chama (nao a do proprio `completeStructured`) pode dar certo. */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "StructuredCompletionError";
  }
}

/** Uma mensagem do usuario sem os campos que o pi exige; o `completeStructured` completa o resto. */
export interface UserTurn {
  role: "user";
  content: string;
}

export interface RetryPolicy {
  enabled: boolean;
  /** No maximo tantas repeticoes (a chamada inicial nao conta). */
  maxRetries: number;
  baseDelayMs: number;
  maxAgentDelayMs?: number;
}

/** O log da execucao que recebe a atualizacao `usage` de cada chamada: `store.log` do `AgentsStore`. */
export interface UsageLog {
  append(runId: string, entries: SanitizedEntry[], fence?: JobFence): Promise<unknown>;
}

export interface CompleteStructuredInput<S extends z.ZodType> {
  /** O modelo e como chama-lo (`resolveProviderModel`). */
  model: ResolvedModel;
  system: string;
  messages: readonly (UserTurn | Message)[];
  /** O schema da resposta. Tem de descrever um objeto: ele vira os parametros da ferramenta que o modelo chama. */
  schema: S;
  /** O nome da ferramenta, para o modelo e para o log. Padrao `respond`. */
  toolName?: string;
  toolDescription?: string;
  /** O esforco do seletor. Sem valor, o raciocinio fica desligado: custa 1 a 3 s por chamada. */
  effort?: ModelEffort;
  signal?: AbortSignal;
  /** O orcamento da chamada inteira, com as repeticoes. Estourou, falha como `timeout`. */
  timeoutMs?: number;
  /** Espera e repete erros transitorios do provedor. Padrao: duas repeticoes, 500 ms de base. */
  retry?: RetryPolicy;
  /** Quantas respostas invalidas se aceita ate desistir; a cada uma o modelo ve o erro. Padrao 2 (uma correcao). */
  maxAttempts?: number;
  maxTokens?: number;
  /** Com a execucao, cada chamada ao modelo grava uma atualizacao `usage` no log dela. */
  run?: { store: { log: UsageLog }; runId: string; fence?: JobFence };
  /** A chamada nao e rodada do agente da execucao: o `usage` sai com esta marca, sem `round`. */
  purpose?: UsagePurpose;
}

export interface CompleteStructuredResult<T> {
  value: T;
  /** Respostas pedidas ao modelo ate uma valer (1 sem correcao). */
  attempts: number;
  usage: StructuredUsage;
  provider: string;
  model: string;
  /** O raciocinio da resposta aceita, quando o modelo o entrega. */
  reasoning?: string;
}

const DEFAULT_TOOL = "respond";
const DEFAULT_RETRY: RetryPolicy = { enabled: true, maxRetries: 2, baseDelayMs: 500, maxAgentDelayMs: 5_000 };
const DEFAULT_MAX_ATTEMPTS = 2;
const DEFAULT_MAX_TOKENS = 16_000;

const emptyUsage = (): StructuredUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 });

/** JSON Schema de um schema Zod, na forma que a ferramenta recebe (a dos argumentos) e sem o `$schema` que alguns provedores recusam. */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return rest;
}

/** O objeto JSON de uma resposta em texto, mesmo cercado de crases ou de uma frase. Lanca sem objeto ou se ele nao fecha. */
export function jsonReply(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("no JSON object in the reply");
  return JSON.parse(text.slice(start, end + 1));
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error && signal.reason.name !== "AbortError" ? signal.reason : new RunCancelledError();
}

function describeIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(raiz)"}: ${issue.message}`).join("; ");
}

type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

function parseReply<T>(message: AssistantMessage, toolName: string, schema: z.ZodType<T>): Parsed<T> {
  const call = message.content.find((block): block is ToolCall => block.type === "toolCall" && block.name === toolName);
  let raw: unknown;
  if (call) {
    if (call.argumentsError) return { ok: false, reason: call.argumentsError };
    raw = call.arguments;
  } else {
    const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    try {
      raw = jsonReply(text);
    } catch {
      return { ok: false, reason: `A resposta nao chamou a ferramenta "${toolName}" nem trouxe um objeto JSON.` };
    }
  }
  const parsed = schema.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: describeIssues(parsed.error) };
}

/**
 * Uma chamada ao modelo com a resposta presa a um schema, sem laco de agente. O pi 1.9.1 nao tem formato de resposta
 * nem `toolChoice` que force uma ferramenta, entao: o modelo recebe uma ferramenta so (o schema como parametros, com
 * amostragem restrita ao JSON Schema onde o provedor a tem) e o prompt manda chama-la; a resposta e validada com o zod.
 * Sem chamada de ferramenta, um objeto JSON no texto tambem vale. Resposta invalida volta ao modelo como erro da
 * ferramenta (ou pedido de correcao) e e repetida ate `maxAttempts`.
 *
 * Erros transitorios do provedor sao repetidos pelo `retryAssistantCall` do pi; estouro de contexto falha na hora
 * (`isContextOverflow`); o custo de cada chamada vem de `calculateCost`. Com `run`, grava uma atualizacao `usage` por chamada.
 */
export async function completeStructured<S extends z.ZodType>(
  input: CompleteStructuredInput<S>,
): Promise<CompleteStructuredResult<z.output<S>>> {
  const toolName = input.toolName ?? DEFAULT_TOOL;
  const parameters = jsonSchemaOf(input.schema);
  if (parameters.type !== "object") {
    throw new TypeError("The structured schema must describe a JSON object (type object): it becomes the tool parameters");
  }
  const { signal } = input;
  if (signal?.aborted) throw abortReason(signal);

  const pi = await loadPi();
  const { model, streamFn } = input.model;
  const timeout = input.timeoutMs === undefined ? undefined : AbortSignal.timeout(input.timeoutMs);
  const guards = [signal, timeout].filter((guard): guard is AbortSignal => guard !== undefined);
  const combined = guards.length > 1 ? AbortSignal.any(guards) : guards[0];

  const total = emptyUsage();
  const maxAttempts = Math.max(1, input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const fail = (code: StructuredFailureCode, message: string, retryable: boolean) =>
    new StructuredCompletionError(code, message, { ...total }, retryable);

  const reasoning = reasoningFor(pi.ai, model, input.effort);
  const tool = {
    name: toolName,
    description: input.toolDescription ?? "Entrega a resposta no formato pedido.",
    parameters,
    constrainedSampling: { type: "json_schema" as const, strict: "prefer" as const },
  };
  const instruction = [
    input.system,
    "",
    CONTENT_RULE,
    "",
    "# Formato da resposta",
    `Responda chamando a ferramenta "${toolName}" exatamente uma vez, com os argumentos no formato dela, e sem texto fora da chamada.`,
  ].join("\n");

  const base = input.messages.map((message) =>
    "timestamp" in message ? message : { ...message, timestamp: Date.now() },
  ) as Message[];
  const thread: Message[] = [...base];

  for (let attempt = 1; ; attempt += 1) {
    const context = {
      messages: [{ role: "system", content: instruction, toolsAdded: [tool] }, ...thread],
    } as unknown as Parameters<StreamFn>[1];
    const options = {
      maxTokens: Math.min(input.maxTokens ?? DEFAULT_MAX_TOKENS, model.maxTokens),
      ...(reasoning ? { reasoning } : {}),
      ...(combined ? { signal: combined } : {}),
    };

    const message = await pi.ai.retryAssistantCall(
      async () => (await streamFn(model, context, options)).result(),
      input.retry ?? DEFAULT_RETRY,
      combined,
    );

    const cost = pi.ai.calculateCost(model, message.usage);
    const spent: StructuredUsage = {
      input: message.usage.input,
      output: message.usage.output,
      cacheRead: message.usage.cacheRead,
      cacheWrite: message.usage.cacheWrite,
      costUsd: cost.total,
    };
    total.input += spent.input;
    total.output += spent.output;
    total.cacheRead += spent.cacheRead;
    total.cacheWrite += spent.cacheWrite;
    total.costUsd += spent.costUsd;
    await recordUsage(input.run, model, message, cost, input.purpose ? { purpose: input.purpose } : { round: attempt });

    if (signal?.aborted) throw abortReason(signal);
    if (timeout?.aborted) throw fail("timeout", `The model call exceeded ${input.timeoutMs} ms`, true);
    if (message.stopReason === "aborted") throw new RunCancelledError();
    if (message.stopReason === "error") {
      if (pi.ai.isContextOverflow(message, model.contextWindow)) {
        throw fail("overflow", message.errorMessage ?? "The request exceeds the context window of the model", false);
      }
      throw fail("provider", message.errorMessage ?? "The model call failed", false);
    }
    if (pi.ai.isContextOverflow(message, model.contextWindow)) {
      throw fail("overflow", "The request exceeds the context window of the model", false);
    }

    const parsed = parseReply(message, toolName, input.schema);
    if (parsed.ok) {
      const thought = message.content
        .flatMap((block) => (block.type === "thinking" && block.thinking.trim() ? [block.thinking.trim()] : []))
        .join("\n\n");
      return {
        value: parsed.value as z.output<S>,
        attempts: attempt,
        usage: { ...total },
        provider: model.provider,
        model: model.id,
        ...(thought ? { reasoning: thought } : {}),
      };
    }
    if (attempt >= maxAttempts) {
      throw fail("invalid", `The model did not return a valid response after ${attempt} attempt(s): ${parsed.reason}`, false);
    }
    thread.push(...correction(message, toolName, parsed.reason));
  }
}

/** O nivel de raciocinio efetivo do esforco pedido neste modelo; `undefined` deixa o raciocinio desligado. */
function reasoningFor(
  ai: { getSupportedThinkingLevels: (model: Model<Api>) => readonly string[] },
  model: Model<Api>,
  effort: ModelEffort | undefined,
): ThinkingLevel | undefined {
  if (!effort) return undefined;
  const level = thinkingLevelFor(effort, ai.getSupportedThinkingLevels(model));
  return level === "off" ? undefined : (level as ThinkingLevel);
}

/** O que o modelo ve depois de uma resposta recusada: o erro da ferramenta (ou um pedido de correcao, se nao a chamou). */
function correction(message: AssistantMessage, toolName: string, reason: string): Message[] {
  const call = message.content.find((block): block is ToolCall => block.type === "toolCall" && block.name === toolName);
  const text = `A resposta nao vale: ${reason}. Responda de novo, no formato pedido.`;
  const at = Date.now();
  if (call) {
    return [
      message,
      { role: "toolResult", toolCallId: call.id, toolName, content: [{ type: "text", text }], isError: true, timestamp: at },
    ] as Message[];
  }
  return [message, { role: "user", content: text, timestamp: at }] as Message[];
}

async function recordUsage(
  run: CompleteStructuredInput<z.ZodType>["run"],
  model: Model<Api>,
  message: AssistantMessage,
  cost: AssistantMessage["usage"]["cost"],
  call: { round: number } | { purpose: UsagePurpose },
): Promise<void> {
  if (!run) return;
  const { usage } = message;
  if (usage.input + usage.output + usage.cacheRead + usage.cacheWrite === 0) return;
  const payload = buildUsageUpdatePayload({
    provider: message.provider || model.provider,
    modelId: message.model || model.id,
    model,
    usage: { ...usage, cost },
    ...call,
    at: new Date(message.timestamp || Date.now()),
  });
  await run.store.log.append(run.runId, [sanitizeEntry({ type: "usage", payload })], run.fence);
}
