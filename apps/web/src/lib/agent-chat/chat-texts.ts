import { CHAT_TEXT_MAX_LENGTH, type LocalResponderDto, type ModelOptionsDto, type ModelSelection } from "@repo/contracts";
import { FREE_USAGE_TEXTS } from "@/lib/providers/free-usage";
import { localName } from "@/lib/tasks/local-chat";
import type { AnswerAgent } from "./chat-types";
import { modelName, providerName } from "./model-selection";

/** O aviso do campo quando o texto passa do limite: o que coube fica, o resto foi cortado. */
export const CHAT_TEXT_CUT_NOTICE = `O texto foi cortado: o limite é de ${CHAT_TEXT_MAX_LENGTH.toLocaleString("pt-BR")} caracteres.`;

export const LEAVE_TEXT = "De volta ao assistente da agenda.";
/**
 * Sem nenhum provedor ligado e sem o uso grátis (o `GET /api/requests/model/options` responde 404): o chat explica e leva a
 * Configurações. Quem já gastou o total grátis lê isso dito (`chatOffText`, #493).
 */
export const MODEL_OFF_TEXT = FREE_USAGE_TEXTS.chatOff;

/** "Falando com Sonnet 5.5": o que o chat diz enquanto espera a resposta do agente. */
export function pendingLabelOf(agent: AnswerAgent, selection: ModelSelection | undefined, options: ModelOptionsDto | null, local?: LocalResponderDto): string {
  if (agent === "local") return local?.program === "local-model" ? `${localName(local)} respondendo no seu computador` : `Lendo ${localName(local)}`;
  return selection ? `Falando com ${modelName(options, selection)}` : "Falando com o modelo";
}

/** O que o modo modelo diz ao entrar: o nome do modelo e o do provedor, e como voltar. */
export function modelEnterText(options: ModelOptionsDto, selection: ModelSelection): string {
  return `Agora você está falando com ${modelName(options, selection)} (${providerName(options, selection.provider)}). Escreva /app para voltar ao assistente da agenda.`;
}
