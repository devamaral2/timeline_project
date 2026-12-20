import { FALLBACK_ROLE } from "@repo/contracts/agent-runs";
import type { BonsaiCompletion } from "./bonsai";
import { type AgentTools, ROUTER_LABEL_NAMES, ROUTER_LABELS, ROUTER_SYSTEM_PROMPT, ROUTING_CONFIG, type RouterLabel, routerUserText } from "./config";
import type { Clock } from "./ports";
import { RoutingUnavailableError } from "./ports";
import { type AgentRole, roleForTools } from "./role";
import { findSensitivePattern, SensitiveDataError } from "./sensitive";

export type RoutingDestination = "query" | "write" | "config" | "agent";

/** Quem decidiu: o Bonsai, o proprio usuario (`fallback:`, decidido por quem despacha) ou o caminho de seguranca. */
export type RoutingSource = "bonsai" | "forced" | "fallback";

/** Uma resposta por pergunta, no formato que o registro guarda. O Bonsai responde um rotulo, entao fica vazio com ele. */
export interface RoutingAnswer {
  choice: "yes" | "no";
  confidence: number;
  probability: number;
}

export interface RoutingInput {
  message: string;
}

export interface RoutingDecision {
  destination: RoutingDestination;
  /** 1 quando o Bonsai respondeu (um rotulo, sem probabilidade); 0 nos caminhos de fallback. */
  confidence: number;
  answers: Record<string, RoutingAnswer>;
  latencyMs: number;
  /** O modelo que respondeu; `null` quando nao foi consultado ou falhou. */
  model: string | null;
  source: RoutingSource;
  reason?: string;
  /** O rotulo que o Bonsai deu, para o registro. */
  label?: RouterLabel;
  /** Com o destino `agent`: as ferramentas que o Bonsai escolheu para o proximo agente. Ausente quando ele nao respondeu. */
  tools?: AgentTools;
  /** Com o destino `agent` (ADR 0051): o papel do agente geral, das ferramentas. */
  role?: AgentRole;
  /** Quem escolheu o papel: `bonsai`, `forced` (o prefixo `fallback:`) ou `fallback` (na duvida: researcher). */
  roleSource?: RoutingSource;
}

export interface RoutingDeps {
  complete: BonsaiCompletion;
  clock: Clock;
  signal?: AbortSignal;
}

/** Os milissegundos desde `startedAt`, inteiros e nunca negativos (o relogio pode voltar). */
function elapsed(clock: Clock, startedAt: number): number {
  return Math.max(0, Math.round(clock() - startedAt));
}

function failureReason(error: unknown): string {
  return error instanceof RoutingUnavailableError ? `bonsai_${error.reason}` : "bonsai_error";
}

function isLabel(text: string): text is RouterLabel {
  return (ROUTER_LABEL_NAMES as string[]).includes(text);
}

/**
 * Decide o que fazer com o pedido, nesta ordem:
 * 1. dado sensivel: o filtro de padroes (`findSensitivePattern`) e, depois, o rotulo `SENSIVEL` do Bonsai lancam
 *    `SensitiveDataError`; quem chama transforma em erro da execucao;
 * 2. `consulta`, `registro` e `config` escolhem o destino do banco ou da configuracao;
 * 3. o resto vai ao agente geral, com as ferramentas que o Bonsai escolheu (`tools`) e o papel delas (`role`).
 * O Bonsai fora do ar (ou um rotulo que nao existe) manda ao agente geral como `researcher`, com a razao: o filtro de
 * padroes ja rodou, mas o que so o Bonsai pega (uma senha solta) passa nesse caso. Nao escreve nada: o worker grava
 * `toRunUpdate(decision)` na execucao.
 */
export async function decideRoute(input: RoutingInput, deps: RoutingDeps): Promise<RoutingDecision> {
  const pattern = findSensitivePattern(input.message);
  if (pattern) throw new SensitiveDataError("pattern", pattern);

  const startedAt = deps.clock();
  let text: string;
  let model: string;
  try {
    const response = await deps.complete({
      system: ROUTER_SYSTEM_PROMPT,
      user: routerUserText(input.message),
      choices: ROUTER_LABEL_NAMES,
      maxTokens: ROUTING_CONFIG.maxTokens,
      timeoutMs: ROUTING_CONFIG.timeoutMs,
      signal: deps.signal,
    });
    text = response.text.trim();
    model = response.model;
  } catch (error) {
    if (deps.signal?.aborted) throw error;
    return fallback(elapsed(deps.clock, startedAt), null, failureReason(error));
  }

  const latencyMs = elapsed(deps.clock, startedAt);
  if (!isLabel(text)) return fallback(latencyMs, model, "bonsai_label");
  const label: RouterLabel = text;
  const meaning = ROUTER_LABELS[label];
  if ("sensitive" in meaning) throw new SensitiveDataError("bonsai");
  const base: Omit<RoutingDecision, "destination"> = { confidence: 1, answers: {}, latencyMs, model, source: "bonsai", label };
  if (meaning.destination !== "agent") return { ...base, destination: meaning.destination };
  return { ...base, destination: "agent", tools: meaning.tools, role: roleForTools(meaning.tools), roleSource: "bonsai" };
}

function fallback(latencyMs: number, model: string | null, reason: string): RoutingDecision {
  return { destination: "agent", confidence: 0, answers: {}, latencyMs, model, source: "fallback", reason, role: FALLBACK_ROLE, roleSource: "fallback" };
}

/**
 * A decisao de quem escolheu o destino sem a roteadora: o pedido com o prefixo `fallback:` vai direto ao agente geral, com o
 * papel da duvida (researcher). Quem despacha detecta o prefixo e usa isto para registrar a escolha (`source: "forced"`).
 */
export function forcedDecision(destination: RoutingDestination = "agent"): RoutingDecision {
  const decision: RoutingDecision = { destination, confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" };
  return destination === "agent" ? { ...decision, role: FALLBACK_ROLE, roleSource: "forced" } : decision;
}
