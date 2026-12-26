/**
 * A segunda chamada do Roteador (spec #509): com o rotulo `perguntar`, o mesmo modelo escreve uma pergunta curta e duas ou tres
 * opcoes, cada uma ligada a um agente da lista ou a Conversa. O modelo responde com os rotulos, nunca com ids. O que ele escreveu
 * leu o texto da pessoa: passa por `clean`, vira uma linha e e cortado; o que nao forma uma pergunta nao vale.
 */
import type { TurnOptionDto } from "@repo/contracts";
import { z } from "zod";
import type { NoAnswerReason, SchemaCompletion } from "./choice";
import {
  agentLabel,
  ASK_OPTION_MAX,
  ASK_OPTIONS,
  ASK_QUESTION_MAX,
  ASK_SYSTEM_PROMPT,
  CONVERSATION_LABEL,
  type PreviousExchange,
  routerUserText,
  ROUTING_CONFIG,
  type RoutingAgent,
} from "./config";

/** A pergunta do Roteador e as respostas prontas. */
export interface RouterQuestion {
  text: string;
  options: TurnOptionDto[];
}

export interface AskInput {
  message: string;
  agents: readonly RoutingAgent[];
  previous?: PreviousExchange;
  signal?: AbortSignal;
}

export interface AskDeps {
  complete: SchemaCompletion;
  /** O que quem chama tira do texto do modelo (dado sensivel, chaves da execucao) antes do corte. */
  clean: (text: string) => string;
}

/** O formato pedido ao modelo: a contagem das opcoes e conferida aqui, porque nem todo provedor aceita limites no esquema. */
function replySchema(labels: [string, ...string[]]) {
  return z
    .strictObject({ pergunta: z.string(), opcoes: z.array(z.strictObject({ texto: z.string(), quem: z.enum(labels) })) })
    .superRefine((reply, context) => {
      if (reply.opcoes.length < ASK_OPTIONS.min || reply.opcoes.length > ASK_OPTIONS.max) context.addIssue({ code: "custom", message: "opcoes" });
    });
}

/** O texto de uma opcao e a mensagem de quem a toca: nada que o app leia como comando. */
const isCommand = (text: string): boolean => text.startsWith("/") || /^fallback\s*:/i.test(text);

export async function askPerson(input: AskInput, deps: AskDeps): Promise<{ question: RouterQuestion } | { question: null; reason: NoAnswerReason }> {
  const result = await deps.complete({
    system: ASK_SYSTEM_PROMPT,
    user: routerUserText(input.message, input.agents, input.previous),
    schema: replySchema([CONVERSATION_LABEL, ...input.agents.map((_, index) => agentLabel(index))]),
    maxTokens: ROUTING_CONFIG.askMaxTokens,
    timeoutMs: ROUTING_CONFIG.askTimeoutMs,
    ...(input.signal ? { signal: input.signal } : {}),
  });
  if (result.answer === null) return { question: null, reason: result.reason };

  // Limpa antes de cortar: cortado primeiro, um valor sensivel pela metade passaria.
  const line = (text: string, max: number) => [...deps.clean(text).replace(/\s+/g, " ").trim()].slice(0, max).join("").trimEnd();
  const text = line(result.answer.pergunta, ASK_QUESTION_MAX);
  const options = result.answer.opcoes.map((option, index): TurnOptionDto => {
    const agent = input.agents.find((_, position) => agentLabel(position) === option.quem);
    return {
      id: String(index + 1),
      text: line(option.texto, ASK_OPTION_MAX),
      ...(agent ? { agent: { id: agent.id, name: agent.name, icon: agent.icon } } : {}),
    };
  });
  const distinct = new Set(options.map((option) => option.text)).size === options.length;
  if (!text || !distinct || options.some((option) => !option.text || isCommand(option.text))) return { question: null, reason: "out_of_list" };
  return { question: { text, options } };
}
