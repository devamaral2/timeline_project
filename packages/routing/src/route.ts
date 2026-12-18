import { isAccepted, type RoutingAnswer } from "./answer";
import { type AskedQuestionName, QUESTION_NAMES, ROLE_QUESTION_NAMES, ROLE_QUESTIONS_SEPARATE_CALL, ROUTING_CONFIG } from "./config";
import type { Clock, StructuredCompletion } from "./ports";
import { RoutingUnavailableError } from "./ports";
import {
  ROLE_SYSTEM_PROMPT,
  ROUTING_SYSTEM_PROMPT,
  ROUTING_TOOL_NAME,
  ROUTING_WITH_ROLE_SYSTEM_PROMPT,
  roleResponseSchema,
  routingPrompt,
  routingResponseSchema,
  routingWithRoleResponseSchema,
} from "./prompt";
import { type AgentRole, decideRole } from "./role";
import { FALLBACK_ROLE } from "@repo/contracts/agent-runs";

export type RoutingDestination = "query" | "write" | "config" | "agent";

/** Quem decidiu: a roteadora, o proprio usuario (`fallback:`, decidido por quem despacha) ou o caminho de seguranca. */
export type RoutingSource = "jev" | "forced" | "fallback";

export type { RoutingAnswer };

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
  /** Uma resposta por pergunta feita (as de destino e, no destino `agent`, `web` e `code`); vazio quando a roteadora nao respondeu. */
  answers: Partial<Record<AskedQuestionName, RoutingAnswer>>;
  latencyMs: number;
  /** O modelo que respondeu; `null` quando nao foi consultado ou falhou. */
  model: string | null;
  source: RoutingSource;
  reason?: string;
  /** Com o destino `agent` (ADR 0051): o papel do agente geral. Nos outros destinos, ausente. */
  role?: AgentRole;
  /** Quem escolheu o papel: `jev`, `forced` (o prefixo `fallback:`) ou `fallback` (na duvida: researcher). */
  roleSource?: RoutingSource;
}

export interface RoutingDeps {
  complete: StructuredCompletion;
  clock: Clock;
  signal?: AbortSignal;
  /**
   * Faz as perguntas de papel (`web`, `code`) e poe `role` na decisao do destino `agent`. So o servico do agente usa o papel
   * (ADR 0051): quem nao o tem (o worker sem `AGENT_SERVICE_URL`) deixa isto desligado e a roteadora faz as tres perguntas de
   * antes, sem `role`. Padrao: desligado.
   */
  withRole?: boolean;
  /** As perguntas de papel numa segunda chamada, so no destino `agent`; sem valor, `ROLE_QUESTIONS_SEPARATE_CALL`. */
  roleQuestionsSeparateCall?: boolean;
}

/** Os milissegundos desde `startedAt`, inteiros e nunca negativos (o relogio pode voltar). */
function elapsed(clock: Clock, startedAt: number): number {
  return Math.max(0, Math.round(clock() - startedAt));
}

function failureReason(error: unknown): string {
  return error instanceof RoutingUnavailableError ? `jev_${error.reason}` : "jev_error";
}

type RawAnswers = Record<string, { choice: "yes" | "no"; probability: number }>;

function toAnswers<N extends AskedQuestionName>(raw: RawAnswers, names: readonly N[]): Partial<Record<N, RoutingAnswer>> {
  const answers: Partial<Record<N, RoutingAnswer>> = {};
  for (const name of names) {
    const { choice, probability } = raw[name] as RawAnswers[string];
    answers[name] = { choice, probability, confidence: Math.max(0, 2 * probability - 1) };
  }
  return answers;
}

/**
 * Decide para onde o pedido vai: um unico `yes` certo escolhe `query`, `write` ou `config`. Nenhum `yes` e uma tarefa
 * de agente (`agent`). Um `yes` incerto, mais de um `yes` ou a roteadora fora do ar tambem vao ao agente geral, como
 * fallback. Nao escreve nada: o worker grava `toRunUpdate(decision)` na execucao.
 *
 * Com o destino `agent` a decisao traz tambem o papel do agente (`decideRole`, ADR 0051), pelas respostas de `web` e `code`.
 * Elas vao na mesma chamada das tres de destino ou, com `roleQuestionsSeparateCall`, numa segunda chamada so para o destino
 * `agent`. `web` e `code` nunca escolhem destino: so as tres primeiras contam.
 */
export async function decideRoute(input: RoutingInput, deps: RoutingDeps): Promise<RoutingDecision> {
  const startedAt = deps.clock();
  const asked = input.askedAt ?? new Date(startedAt);
  const withRole = deps.withRole === true;
  const separate = withRole && (deps.roleQuestionsSeparateCall ?? ROLE_QUESTIONS_SEPARATE_CALL);
  const together = withRole && !separate;
  const prompt = routingPrompt({
    message: input.message,
    screen: input.screen ?? null,
    now: asked.toISOString(),
    nowLocal: input.nowLocal,
  });
  const call = (request: { system: string; questions: readonly string[]; schema: typeof routingResponseSchema | typeof routingWithRoleResponseSchema | typeof roleResponseSchema }) =>
    deps.complete({ ...request, prompt, toolName: ROUTING_TOOL_NAME, timeoutMs: ROUTING_CONFIG.timeoutMs, signal: deps.signal });

  let raw: RawAnswers;
  let model: string;
  try {
    const completion = together
      ? await call({ system: ROUTING_WITH_ROLE_SYSTEM_PROMPT, questions: [...QUESTION_NAMES, ...ROLE_QUESTION_NAMES], schema: routingWithRoleResponseSchema })
      : await call({ system: ROUTING_SYSTEM_PROMPT, questions: QUESTION_NAMES, schema: routingResponseSchema });
    raw = (together ? routingWithRoleResponseSchema : routingResponseSchema).parse(completion.value).answers;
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
      ...(withRole ? { role: FALLBACK_ROLE, roleSource: "fallback" } : {}),
    };
  }

  const answers: Partial<Record<AskedQuestionName, RoutingAnswer>> = toAnswers(raw, together ? [...QUESTION_NAMES, ...ROLE_QUESTION_NAMES] : QUESTION_NAMES);
  const yes = QUESTION_NAMES.filter((name) => answers[name]?.choice === "yes");
  const [only] = yes;
  const chosen = only ? answers[only] : undefined;
  if (only && yes.length === 1 && chosen && isAccepted(chosen)) {
    return { destination: only, confidence: chosen.confidence, answers, latencyMs: elapsed(deps.clock, startedAt), model, source: "jev" };
  }

  // O destino e o agente geral: falta o papel. Na segunda chamada o que falha deixa o researcher, sem derrubar o destino.
  if (separate) {
    try {
      const second = await call({ system: ROLE_SYSTEM_PROMPT, questions: ROLE_QUESTION_NAMES, schema: roleResponseSchema });
      Object.assign(answers, toAnswers(roleResponseSchema.parse(second.value).answers, ROLE_QUESTION_NAMES));
    } catch (error) {
      if (deps.signal?.aborted) throw error;
    }
  }
  const decided = withRole ? decideRole(answers) : undefined;
  const roleFields = decided ? { role: decided.role, roleSource: decided.source } : {};

  const latencyMs = elapsed(deps.clock, startedAt);
  if (!only) {
    const noes = QUESTION_NAMES.map((name) => answers[name]?.confidence ?? 0);
    return { destination: "agent", confidence: Math.min(...noes), answers, latencyMs, model, source: "jev", ...roleFields };
  }
  return { destination: "agent", confidence: 0, answers, latencyMs, model, source: "fallback", reason: "uncertain", ...roleFields };
}

/**
 * A decisao de quem escolheu o destino sem a roteadora: o pedido com o prefixo `fallback:` vai direto ao agente geral. Quem
 * despacha detecta o prefixo e usa isto para registrar a escolha com o mesmo formato (`source: "forced"`).
 */
export function forcedDecision(destination: RoutingDestination = "agent", options: { withRole?: boolean } = {}): RoutingDecision {
  const decision: RoutingDecision = { destination, confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" };
  // Sem as perguntas, o `fallback:` pede o agente geral e, com o servico do agente (`withRole`), fica com o papel da duvida: researcher (ADR 0051).
  return destination === "agent" && options.withRole ? { ...decision, role: FALLBACK_ROLE, roleSource: "forced" } : decision;
}
