import { FALLBACK_ROLE } from "@repo/contracts/agent-runs";
import { asksForArtifactType } from "./artifact-type-request";
import type { ChoiceCompletion } from "./choice";
import { type AgentTools, ROUTER_LABEL_NAMES, ROUTER_LABELS, ROUTER_SYSTEM_PROMPT, ROUTING_CONFIG, type RouterLabel, routerUserText } from "./config";
import type { Clock } from "./ports";
import { type AgentRole, roleForTools } from "./role";
import { SensitiveDataError } from "./sensitive";

export type RoutingDestination = "query" | "write" | "config" | "agent";

/** Quem decidiu: a roteadora, o proprio usuario (`fallback:`, decidido por quem despacha) ou o caminho de seguranca. */
export type RoutingSource = "router" | "forced" | "fallback";

/** Uma resposta por pergunta, no formato que o registro guarda. A roteadora responde um rotulo, entao fica vazio com ela. */
export interface RoutingAnswer {
  choice: "yes" | "no";
  confidence: number;
  probability: number;
}

export interface RoutingInput {
  message: string;
  /** Outro modelo para a roteadora (a escolha da pessoa, #434); sem valor, o da porta. */
  model?: string;
  /** A chave que vai com `model`; sem valor, a da porta. */
  apiKey?: string;
}

export interface RoutingDecision {
  destination: RoutingDestination;
  /** 1 quando a roteadora respondeu (um rotulo, sem probabilidade); 0 nos caminhos de fallback. */
  confidence: number;
  answers: Record<string, RoutingAnswer>;
  latencyMs: number;
  /** O modelo que respondeu; `null` quando nao foi consultado ou falhou. */
  model: string | null;
  source: RoutingSource;
  reason?: string;
  /** O rotulo que a roteadora deu, para o registro. */
  label?: RouterLabel;
  /** Com o destino `agent`: as ferramentas que a roteadora escolheu para o proximo agente. Ausente quando ela nao respondeu. */
  tools?: AgentTools;
  /** Com o destino `agent` (ADR 0051): o papel do agente geral, das ferramentas. */
  role?: AgentRole;
  /** Quem escolheu o papel: `router`, `forced` (o prefixo `fallback:`) ou `fallback` (na duvida: researcher). */
  roleSource?: RoutingSource;
}

export interface RoutingDeps {
  complete: ChoiceCompletion;
  clock: Clock;
  signal?: AbortSignal;
}

/** Os milissegundos desde `startedAt`, inteiros e nunca negativos (o relogio pode voltar). */
function elapsed(clock: Clock, startedAt: number): number {
  return Math.max(0, Math.round(clock() - startedAt));
}

function isLabel(text: string): text is RouterLabel {
  return (ROUTER_LABEL_NAMES as string[]).includes(text);
}

/**
 * Decide o que fazer com o pedido, nesta ordem:
 * 1. o rotulo `SENSIVEL` lanca `SensitiveDataError`; quem chama transforma em erro da execucao;
 * 2. `consulta`, `registro` e `config` escolhem o destino do banco ou da configuracao; o `registro` que manda criar ou mudar
 *    um tipo de artefato vai ao agente geral (`asksForArtifactType`);
 * 3. o resto vai ao agente geral, com as ferramentas que a roteadora escolheu (`tools`) e o papel delas (`role`).
 * Sem resposta do modelo (ou com um rotulo que nao existe), o pedido vai ao agente geral como `researcher`, com o motivo
 * (`router_<motivo>`). O sanitizador ja rodou em quem chama (#446), mas o que so o rotulo pega passa nesse caso. Cancelado
 * por quem pediu, lanca o motivo do cancelamento. Nao escreve nada: o worker grava `toRunUpdate(decision)` na execucao.
 */
export async function decideRoute(input: RoutingInput, deps: RoutingDeps): Promise<RoutingDecision> {
  const startedAt = deps.clock();
  const result = await deps.complete({
    system: ROUTER_SYSTEM_PROMPT,
    user: routerUserText(input.message),
    choices: ROUTER_LABEL_NAMES,
    timeoutMs: ROUTING_CONFIG.timeoutMs,
    ...(deps.signal ? { signal: deps.signal } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.apiKey ? { apiKey: input.apiKey } : {}),
  });
  // A porta nao lanca: um cancelamento volta como "sem resposta" e nao pode virar decisao.
  deps.signal?.throwIfAborted();

  const latencyMs = elapsed(deps.clock, startedAt);
  if (result.answer === null) return fallback(latencyMs, `router_${result.reason}`);
  if (!isLabel(result.answer)) return fallback(latencyMs, "router_out_of_list");
  const label: RouterLabel = result.answer;
  const meaning = ROUTER_LABELS[label];
  if ("sensitive" in meaning) throw new SensitiveDataError();
  const base: Omit<RoutingDecision, "destination"> = { confidence: 1, answers: {}, latencyMs, model: result.model, source: "router", label };
  // Criar ou mudar um tipo de artefato e do agente geral, mesmo quando a roteadora ve so os dados que vieram junto.
  if (label === "registro" && asksForArtifactType(input.message)) {
    return { ...base, reason: "artifact_type_request", destination: "agent", tools: "nenhuma", role: roleForTools("nenhuma"), roleSource: "router" };
  }
  if (meaning.destination !== "agent") return { ...base, destination: meaning.destination };
  return { ...base, destination: "agent", tools: meaning.tools, role: roleForTools(meaning.tools), roleSource: "router" };
}

function fallback(latencyMs: number, reason: string): RoutingDecision {
  return { destination: "agent", confidence: 0, answers: {}, latencyMs, model: null, source: "fallback", reason, role: FALLBACK_ROLE, roleSource: "fallback" };
}

/**
 * A decisao de quem escolheu o destino sem a roteadora: o pedido com o prefixo `fallback:` vai direto ao agente geral, com o
 * papel da duvida (researcher). Quem despacha detecta o prefixo e usa isto para registrar a escolha (`source: "forced"`).
 */
export function forcedDecision(destination: RoutingDestination = "agent"): RoutingDecision {
  const decision: RoutingDecision = { destination, confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" };
  return destination === "agent" ? { ...decision, role: FALLBACK_ROLE, roleSource: "forced" } : decision;
}
