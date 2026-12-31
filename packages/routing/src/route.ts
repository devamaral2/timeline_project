import { type AgentRole, FALLBACK_ROLE, type RoutedAgent } from "@repo/contracts/agent-runs";
import { asksForArtifactType } from "./artifact-type-request";
import { askPerson, type RouterQuestion } from "./ask";
import type { ChoiceCompletion, SchemaCompletion } from "./choice";
import {
  agentLabel,
  type AnsweredQuestion,
  ASK_LABEL,
  type PreviousExchange,
  routableAgents,
  ROUTER_LABEL_NAMES,
  ROUTER_LABELS,
  ROUTER_SYSTEM_PROMPT,
  ROUTING_CONFIG,
  SENSITIVE_LABEL,
  type RouterLabel,
  type RoutingAgent,
  routerUserText,
} from "./config";
import type { Clock } from "./ports";
import { SensitiveDataError } from "./sensitive";

export type { AnsweredQuestion, PreviousExchange, RouterQuestion, RoutingAgent };

export type RoutingDestination = "query" | "write" | "config" | "agent" | "ask";

/** Quem decidiu: o Roteador, o proprio usuario (`fallback:`, decidido por quem despacha) ou o caminho de seguranca. */
export type RoutingSource = "router" | "forced" | "fallback";

/** Uma resposta por pergunta, no formato que o registro guarda. A roteadora responde um rotulo, entao fica vazio com ela. */
export interface RoutingAnswer {
  choice: "yes" | "no";
  confidence: number;
  probability: number;
}

export interface RoutingInput {
  message: string;
  /** Os agentes da pessoa que recebem pedidos, ja sanitizados, na ordem dela; sem eles, so os rotulos de sempre. */
  agents?: readonly RoutingAgent[];
  /** O pedido anterior da conversa, como contexto. */
  previous?: PreviousExchange;
  /** A pergunta do Roteador que este pedido responde por escrito; com ela nao se pergunta de novo. */
  answering?: AnsweredQuestion;
  /** A pessoa leu o aviso de dado sensivel e mandou enviar mesmo assim: o rotulo `SENSIVEL` nao para o pedido. */
  allowSensitive?: boolean;
  /**
   * O pedido chama algo que so `agents` tem (o comando de uma skill, ADR 0106): a resposta e um deles, sem os destinos do app, sem a
   * Conversa e sem pergunta. Quem chama trata a falta de resposta, que segue vindo como a Conversa.
   */
  onlyAgents?: boolean;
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
  /** O rotulo que o Roteador deu, para o registro. */
  label?: string;
  /** Com o destino `agent`: o nivel de acesso com que o pedido roda (o do agente; o da Conversa e app e internet). */
  role?: AgentRole;
  /** Quem escolheu o papel: `router`, `forced` (o prefixo `fallback:`) ou `fallback` (a Conversa, sem resposta). */
  roleSource?: RoutingSource;
  /** O agente da pessoa que atende o pedido; ausente quando e a Conversa ou um destino do app. */
  agent?: RoutedAgent;
  /** Com o destino `ask`: a pergunta a pessoa e as respostas prontas. */
  question?: RouterQuestion;
  /** O pedido responde a pergunta do Roteador da execucao `runId`; com `optionId`, por uma opcao tocada. */
  replyTo?: { runId: string; optionId?: string };
}

export interface RoutingDeps {
  complete: ChoiceCompletion;
  /** Quem escreve a pergunta; sem ele, o Roteador nao oferece `perguntar`. */
  ask?: SchemaCompletion;
  /** O que sai do texto que o modelo escreveu na pergunta (dado sensivel, chaves); sem ele, nada. */
  clean?: (text: string) => string;
  clock: Clock;
  signal?: AbortSignal;
}

/** Os milissegundos desde `startedAt`, inteiros e nunca negativos (o relogio pode voltar). */
function elapsed(clock: Clock, startedAt: number): number {
  return Math.max(0, Math.round(clock() - startedAt));
}

function isFixedLabel(text: string): text is RouterLabel {
  return (ROUTER_LABEL_NAMES as string[]).includes(text);
}

/** O retrato que a decisao guarda: o agente sem o "Quando usar", que so serve a escolha. */
export function portraitOf({ id, name, icon, role, how, model, features, programs, skills }: RoutingAgent): RoutedAgent {
  return { id, name, icon, role, how, model, ...(features ? { features } : {}), ...(programs ? { programs } : {}), ...(skills ? { skills } : {}) };
}

/**
 * Decide o que fazer com o pedido, nesta ordem:
 * 1. o rotulo `SENSIVEL` lanca `SensitiveDataError`; quem chama transforma em erro da execucao. Com `allowSensitive` (a pessoa
 *    avisada mandou enviar mesmo assim) o rotulo nem e oferecido;
 * 2. `consulta`, `registro` e `config` escolhem o destino do banco ou da configuracao; o `registro` que manda criar ou mudar
 *    um tipo de artefato vai a Conversa, que tem as ferramentas dos tipos (`asksForArtifactType`);
 * 3. o rotulo de um agente vai ao agente geral com o acesso (`role`) e o retrato dele (`agent`);
 * 4. `conversa` vai ao agente geral com acesso ao app e a internet, sem agente;
 * 5. `perguntar`, oferecido so com agentes, com quem escreva a pergunta (`deps.ask`) e fora da resposta de uma pergunta, chama o
 *    modelo de novo e devolve o destino `ask` com a pergunta; se ela nao vier, responde a Conversa (`question_<motivo>`).
 * Com `onlyAgents` so valem os rotulos dos agentes (e o `SENSIVEL`).
 * Sem resposta do modelo (ou com um rotulo que nao foi oferecido), responde a Conversa, nunca com codigo, com o motivo
 * (`router_<motivo>`). O sanitizador ja rodou em quem chama (#446), mas o que so o rotulo pega passa nesse caso. Cancelado
 * por quem pediu, lanca o motivo do cancelamento. Nao escreve nada: o worker grava `toRunUpdate(decision)` na execucao.
 */
export async function decideRoute(input: RoutingInput, deps: RoutingDeps): Promise<RoutingDecision> {
  const startedAt = deps.clock();
  const agents = routableAgents(input.agents ?? []);
  const ask = agents.length > 0 && !input.answering && !input.onlyAgents ? deps.ask : undefined;
  const fixed = input.onlyAgents ? [SENSITIVE_LABEL] : ROUTER_LABEL_NAMES;
  const choices = [...fixed.filter((name) => !input.allowSensitive || name !== SENSITIVE_LABEL), ...agents.map((_, index) => agentLabel(index)), ...(ask ? [ASK_LABEL] : [])];
  const result = await deps.complete({
    system: ROUTER_SYSTEM_PROMPT,
    user: routerUserText(input.message, agents, input.previous, input.answering),
    choices,
    timeoutMs: ROUTING_CONFIG.timeoutMs,
    ...(deps.signal ? { signal: deps.signal } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.apiKey ? { apiKey: input.apiKey } : {}),
  });
  // A porta nao lanca: um cancelamento volta como "sem resposta" e nao pode virar decisao.
  deps.signal?.throwIfAborted();

  const latencyMs = elapsed(deps.clock, startedAt);
  const unanswered: RoutingDecision = { destination: "agent", confidence: 0, answers: {}, latencyMs, model: null, source: "fallback" };
  if (result.answer === null) return conversationFallback(unanswered, `router_${result.reason}`);
  const label: string = result.answer;
  const answered: Omit<RoutingDecision, "destination"> = { confidence: 1, answers: {}, latencyMs, model: result.model, source: "router", label };
  if (ask && label === ASK_LABEL) {
    const asked = await askPerson(
      { message: input.message, agents, ...(input.previous ? { previous: input.previous } : {}), ...(deps.signal ? { signal: deps.signal } : {}) },
      { complete: ask, clean: deps.clean ?? ((text) => text) },
    );
    deps.signal?.throwIfAborted();
    const timed = { ...answered, latencyMs: elapsed(deps.clock, startedAt) };
    if (!asked.question) return conversationFallback({ ...timed, destination: "agent" }, `question_${asked.reason}`);
    return { ...timed, destination: "ask", question: asked.question };
  }
  const agent = agents.find((_, index) => agentLabel(index) === label);
  if (agent) return { ...answered, destination: "agent", role: agent.role, roleSource: "router", agent: portraitOf(agent) };
  if (!isFixedLabel(label) || !choices.includes(label)) return conversationFallback(unanswered, "router_out_of_list");
  const meaning = ROUTER_LABELS[label];
  if ("sensitive" in meaning) throw new SensitiveDataError();
  // Criar ou mudar um tipo de artefato e do agente geral, mesmo quando o Roteador ve so os dados que vieram junto. Na resposta
  // de uma pergunta dele, o que se pediu esta no pedido original.
  if (label === "registro" && [input.message, input.answering?.request ?? ""].some(asksForArtifactType)) {
    return { ...answered, reason: "artifact_type_request", destination: "agent", role: FALLBACK_ROLE, roleSource: "router" };
  }
  if (meaning.destination !== "agent") return { ...answered, destination: meaning.destination };
  return { ...answered, destination: "agent", role: FALLBACK_ROLE, roleSource: "router" };
}

/**
 * Responde a Conversa, com app e internet e nunca com codigo: a escolha que havia nao pode valer (o Roteador nao respondeu,
 * o agente sumiu, nao ha modelo para a configuracao). Guarda o que a decisao ja sabia e o motivo.
 */
export function conversationFallback(decision: RoutingDecision, reason: string): RoutingDecision {
  const { agent: _agent, ...kept } = decision;
  return { ...kept, destination: "agent", confidence: 0, source: "fallback", reason, role: FALLBACK_ROLE, roleSource: "fallback" };
}

/**
 * A decisao de quem escolheu o destino sem o Roteador: o pedido com o prefixo `fallback:` vai direto ao agente geral, como
 * Conversa. Quem despacha detecta o prefixo e usa isto para registrar a escolha (`source: "forced"`).
 */
export function forcedDecision(destination: RoutingDestination = "agent"): RoutingDecision {
  const decision: RoutingDecision = { destination, confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" };
  return destination === "agent" ? { ...decision, role: FALLBACK_ROLE, roleSource: "forced" } : decision;
}
