import { z } from "zod";
import { type AskedQuestionName, QUESTION_NAMES, ROLE_QUESTION_NAMES, ROUTING_CONFIG } from "./config";

/** A resposta de uma pergunta: a escolha e a probabilidade de ela estar certa. */
const answerSchema = z.object({
  choice: z.enum(["yes", "no"]),
  /** A probabilidade da escolha dada, de 0 a 1. */
  probability: z.number().min(0).max(1),
});

/** O que o modelo devolve: uma resposta por pergunta de destino. A confianca (`2p - 1`) quem calcula e a roteadora. */
export const routingResponseSchema = z.object({
  answers: z.object({
    query: answerSchema,
    write: answerSchema,
    config: answerSchema,
  }),
});
export type RoutingResponse = z.infer<typeof routingResponseSchema>;

/** As duas perguntas de papel, sozinhas (a segunda chamada, quando as perguntas de papel vao separadas). */
export const roleResponseSchema = z.object({
  answers: z.object({ web: answerSchema, code: answerSchema }),
});

/** Destino e papel numa chamada so (o padrao). */
export const routingWithRoleResponseSchema = z.object({
  answers: routingResponseSchema.shape.answers.extend(roleResponseSchema.shape.answers.shape),
});

export const ROUTING_TOOL_NAME = "answer_questions";

const bullets = (criteria: Record<string, string>) =>
  Object.entries(criteria)
    .map(([key, text]) => `- ${key}: ${text}`)
    .join("\n");

function questionBlock(name: AskedQuestionName): string {
  const question = ROUTING_CONFIG.questions[name];
  return [`## ${name}`, question.instructions, bullets(question.criteria)].join("\n");
}

/** O papel e as perguntas dadas: igual para todo pedido que faz as mesmas perguntas. */
export function routingSystemPrompt(names: readonly AskedQuestionName[]): string {
  return [
    "Voce roteia o pedido de um usuario de um app de agenda e tarefas. Voce nao executa o pedido: so responde, para cada pergunta abaixo, `yes` ou `no`.",
    "Para cada pergunta, entregue tambem a probabilidade (de 0 a 1) de a SUA escolha estar certa: 0,5 e um palpite no escuro, 0,99 e certeza. Seja honesto: na duvida, entregue um valor baixo.",
    "As perguntas sao independentes; responda todas, sobre o pedido inteiro.",
    "",
    ...names.flatMap((name) => [questionBlock(name), ""]),
    `Entregue as respostas chamando a ferramenta "${ROUTING_TOOL_NAME}".`,
  ].join("\n");
}

/** As tres perguntas de destino: o prompt de uma roteadora que nao pergunta o papel. */
export const ROUTING_SYSTEM_PROMPT = routingSystemPrompt(QUESTION_NAMES);

/** As cinco perguntas: o prompt da chamada unica, que tambem escolhe o papel. */
export const ROUTING_WITH_ROLE_SYSTEM_PROMPT = routingSystemPrompt([...QUESTION_NAMES, ...ROLE_QUESTION_NAMES]);

/** As duas perguntas de papel: o prompt da segunda chamada. */
export const ROLE_SYSTEM_PROMPT = routingSystemPrompt(ROLE_QUESTION_NAMES);

export interface RoutingState {
  message: string;
  /** A tela em que o pedido foi feito, quando o cliente a informa. */
  screen: unknown;
  now: string;
  nowLocal?: string;
}

/** A mensagem do usuario para o modelo: o estado do pedido em JSON. */
export function routingPrompt(state: RoutingState): string {
  return JSON.stringify(state);
}
