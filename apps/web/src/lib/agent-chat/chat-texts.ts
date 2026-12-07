import type { ModelOptionsDto, ModelSelection } from "@repo/contracts";
import { LOCAL_ROUTE_NAME } from "@/lib/tasks/local-chat";
import type { AnswerAgent } from "./chat-types";
import { modelName, providerName } from "./model-selection";

export const LEAVE_TEXT = "De volta ao assistente da agenda.";
export const HERMES_OFF_TEXT = "O Hermes está desligado neste ambiente (AI_AUTOMATION).";
export const HERMES_ENTER_TEXT = "Agora você está falando com o Hermes. Escreva /app para voltar ao assistente da agenda.";
export const MODEL_OFF_TEXT = "O modo modelo está desligado neste ambiente.";

/** "Falando com o Hermes" ou "Falando com Sonnet 5.5": o que o chat diz enquanto espera a resposta do agente. */
export function pendingLabelOf(agent: AnswerAgent, selection: ModelSelection | undefined, options: ModelOptionsDto | null): string {
  if (agent === "hermes") return "Falando com o Hermes";
  if (agent === "local") return `Lendo ${LOCAL_ROUTE_NAME}`;
  return selection ? `Falando com ${modelName(options, selection)}` : "Falando com o modelo";
}

/** O que o modo modelo diz ao entrar: o nome do modelo e o do provedor, e como voltar. */
export function modelEnterText(options: ModelOptionsDto, selection: ModelSelection): string {
  return `Agora você está falando com ${modelName(options, selection)} (${providerName(options, selection.provider)}). Escreva /app para voltar ao assistente da agenda.`;
}
