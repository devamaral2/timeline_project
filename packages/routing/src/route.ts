import { QUESTION_NAMES, ROUTING_CONFIG, type QuestionName } from "./config";
import type { Clock, StructuredCompletion } from "./ports";
import { RoutingUnavailableError } from "./ports";
import { ROUTING_SYSTEM_PROMPT, ROUTING_TOOL_NAME, routingPrompt, routingResponseSchema } from "./prompt";

export type RoutingDestination = "query" | "write" | "config" | "agent";

/** Quem decidiu: a roteadora, o proprio usuario (`fallback:`, decidido por quem despacha) ou o caminho de seguranca. */
export type RoutingSource = "jev" | "forced" | "fallback";

export interface RoutingAnswer {
  choice: "yes" | "no";
  /** `2p - 1` da probabilidade da escolha: 0 num palpite, 1 na certeza. */
  confidence: number;
  probability: number;
}

export interface RoutingInput {
  message: string;
  /** A tela em que o pedido foi feito. */
  screen?: unknown;
  /** O instante do pedido, quando nao e o do relogio (um turno de conversa le a hora da mensagem). */
  askedAt?: Date;
  /** A data por extenso no fuso do usuario, para o modelo. */
  nowLocal?: string;
}

export interface RoutingDecision {
  destination: RoutingDestination;
  /** A confianca da resposta que escolheu o destino; 0 nos caminhos de fallback. */
  confidence: number;
  /** Uma resposta por pergunta; vazio quando a roteadora nao respondeu. */
  answers: Partial<Record<QuestionName, RoutingAnswer>>;
  latencyMs: number;
  /** O modelo que respondeu; `null` quando nao foi consultado ou falhou. */
  model: string | null;
  source: RoutingSource;
  reason?: string;
}

export interface RoutingDeps {
  complete: StructuredCompletion;
  clock: Clock;
  signal?: AbortSignal;
}

/** Mesmo criterio do JEV: a confianca e a probabilidade da escolha acima da certeza minima, estritamente. */
function isAccepted(answer: RoutingAnswer): boolean {
  return answer.confidence > ROUTING_CONFIG.minCertainty && answer.probability > ROUTING_CONFIG.minCertainty;
}

/** Os milissegundos desde `startedAt`, inteiros e nunca negativos (o relogio pode voltar). */
function elapsed(clock: Clock, startedAt: number): number {
  return Math.max(0, Math.round(clock() - startedAt));
}

function failureReason(error: unknown): string {
  return error instanceof RoutingUnavailableError ? `jev_${error.reason}` : "jev_error";
}

/**
 * Decide para onde o pedido vai: um unico `yes` certo escolhe `query`, `write` ou `config`. Nenhum `yes` e uma tarefa
 * de agente (`agent`). Um `yes` incerto, mais de um `yes` ou a roteadora fora do ar tambem vao ao agente geral, como
 * fallback. Nao escreve nada: o worker grava `toRunUpdate(decision)` na execucao.
 */
export async function decideRoute(input: RoutingInput, deps: RoutingDeps): Promise<RoutingDecision> {
  const startedAt = deps.clock();
  const asked = input.askedAt ?? new Date(startedAt);

  let response: ReturnType<typeof routingResponseSchema.parse>;
  let model: string;
  try {
    const completion = await deps.complete({
      system: ROUTING_SYSTEM_PROMPT,
      prompt: routingPrompt({
        message: input.message,
        screen: input.screen ?? null,
        now: asked.toISOString(),
        nowLocal: input.nowLocal,
      }),
      schema: routingResponseSchema,
      toolName: ROUTING_TOOL_NAME,
      timeoutMs: ROUTING_CONFIG.timeoutMs,
      signal: deps.signal,
    });
    response = routingResponseSchema.parse(completion.value);
    model = completion.model;
  } catch (error) {
    if (deps.signal?.aborted) throw error;
    return {
      destination: "agent",
      confidence: 0,
      answers: {},
      latencyMs: elapsed(deps.clock, startedAt),
      model: null,
      source: "fallback",
      reason: failureReason(error),
    };
  }

  const latencyMs = elapsed(deps.clock, startedAt);
  const answers: Partial<Record<QuestionName, RoutingAnswer>> = {};
  for (const name of QUESTION_NAMES) {
    const { choice, probability } = response.answers[name];
    answers[name] = { choice, probability, confidence: Math.max(0, 2 * probability - 1) };
  }

  const yes = QUESTION_NAMES.filter((name) => answers[name]?.choice === "yes");
  const [only] = yes;
  if (!only) {
    const noes = QUESTION_NAMES.map((name) => answers[name]?.confidence ?? 0);
    return { destination: "agent", confidence: Math.min(...noes), answers, latencyMs, model, source: "jev" };
  }
  const chosen = answers[only];
  if (yes.length === 1 && chosen && isAccepted(chosen)) {
    return { destination: only, confidence: chosen.confidence, answers, latencyMs, model, source: "jev" };
  }
  return { destination: "agent", confidence: 0, answers, latencyMs, model, source: "fallback", reason: "uncertain" };
}

/**
 * A decisao de quem escolheu o destino sem a roteadora: o pedido com o prefixo `fallback:` vai direto ao agente geral. Quem
 * despacha detecta o prefixo e usa isto para registrar a escolha com o mesmo formato (`source: "forced"`).
 */
export function forcedDecision(destination: RoutingDestination = "agent"): RoutingDecision {
  return { destination, confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" };
}
