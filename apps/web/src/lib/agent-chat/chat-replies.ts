import { isMachineProviderId, type LocalResponderDto, MACHINE_PROVIDER_LABEL, type ModelCompanyDto, type TurnAgentDto, type TurnResponderDto } from "@repo/contracts";
import type { AgentIconId } from "@/components/marks/agent-icons.data";
import { findChoice } from "@/lib/model-picker/rules";
import { PICKER_TEXTS } from "@/lib/model-picker/texts";
import { localName } from "@/lib/tasks/local-chat";
import { EFFORT_LABELS } from "./model-selection";
import type { AgentChatMessage } from "./chat-types";

/**
 * O Roteador na conversa (spec #509): quem encabeça cada resposta, o que o rodapé diz e o estado da pergunta dele. Sem
 * React nem CSS, para o gerador de fixtures do mobile as importar.
 */

export const REPLY_TEXTS = {
  router: PICKER_TEXTS.router,
  conversation: PICKER_TEXTS.conversation,
  choosing: "Escolhendo o agente...",
  options: "Escolha uma resposta",
  awaiting: "aguardando resposta",
  writeYourOwn: "Ou escreva do seu jeito",
  answered: "Essa pergunta já foi respondida.",
  questionGone: "Não achei essa pergunta nesta conversa. Escreva a resposta.",
} as const;

/**
 * Quem encabeça a resposta de um turno: o Roteador quando perguntou, o agente como era na época e, sem agente, a Conversa
 * (o chat ou o próprio app).
 */
export function replierOf(turn: { options?: unknown; agent?: TurnAgentDto }): { name: string; icon: AgentIconId } {
  if (turn.options) return { name: REPLY_TEXTS.router, icon: "router" };
  if (turn.agent) return { name: turn.agent.name, icon: turn.agent.icon };
  return { name: REPLY_TEXTS.conversation, icon: "conversation" };
}

/**
 * O rodapé de uma resposta: "claude haiku 5.5 · médio · anthropic", os nomes como o seletor os mostra (fora da lista, o id do
 * modelo e sem o serviço). Sem o modelo não há rodapé; sem o esforço, ele só sai. No chat local, no lugar do serviço vai o programa
 * do computador que respondeu: "bonsai 2 9b · no seu computador".
 */
export function replyFooter(companies: readonly ModelCompanyDto[], responder: TurnResponderDto, local?: LocalResponderDto): string | undefined {
  const { provider, model, effort } = responder;
  if (local) return [model, localName({ program: local.program })].filter(Boolean).join(" · ").toLowerCase();
  if (!model) return undefined;
  const choice = findChoice(companies, { provider, model });
  // O computador que desligou sai das opções; dele ainda se sabe que foi um computador.
  const away = provider === "claude_code" ? "Claude (local)" : isMachineProviderId(provider) ? MACHINE_PROVIDER_LABEL : undefined;
  const connection = choice?.connection.name ?? away;
  return [choice?.model.name ?? model, effort ? EFFORT_LABELS[effort] : undefined, connection].filter(Boolean).join(" · ").toLowerCase();
}

/** A mensagem da pessoa que o servidor aceitou (ou está aceitando, a `pendingId`) como o turno dela. */
function sent(messages: readonly AgentChatMessage[], id: string, pendingId: string | undefined): boolean {
  return id === pendingId || messages.some((message) => message.id === `${id}-process`);
}

/**
 * O turno da mensagem terminou sem resposta (falhou ou foi cancelado). Sem rede não se sabe: ele pode estar rodando, e o
 * reenvio da mesma mensagem o retoma.
 */
function unanswered(messages: readonly AgentChatMessage[], id: string): boolean {
  return messages.some((message) => message.id === `${id}-error` && message.role === "error" && !message.reuseMessageId);
}

/**
 * O texto com que a pergunta da posição `index` foi respondida, por uma opção tocada ou escrevendo; `undefined` enquanto
 * ela espera. Um envio que a API não aceitou, ou cujo turno terminou sem resposta, não responde.
 */
export function replyText(messages: readonly AgentChatMessage[], index: number, pendingId: string | undefined): string | undefined {
  for (const message of messages.slice(index + 1)) {
    if (message.role === "user" && sent(messages, message.id, pendingId) && !unanswered(messages, message.id)) return message.text;
  }
  return undefined;
}

/** Tira as tentativas de responder a pergunta da execução `runId` que a API não aceitou, com o aviso delas. */
export function withoutUnsentAnswers(messages: AgentChatMessage[], runId: string): AgentChatMessage[] {
  const dropped = new Set(
    messages
      .filter((message) => message.role === "user" && message.answerTo?.runId === runId && !sent(messages, message.id, undefined))
      .flatMap((message) => [message.id, `${message.id}-error`]),
  );
  return messages.filter((message) => !dropped.has(message.id));
}

/**
 * O pedido `pendingId` ainda está com o Roteador: aceito e sem a primeira leitura, ou com o roteamento em curso no rastro. A
 * opção tocada de uma pergunta vai direto ao agente dela, sem ele.
 */
export function choosingAgent(messages: readonly AgentChatMessage[], pendingId: string): boolean {
  if (messages.some((message) => message.id === pendingId && message.role === "user" && message.answerTo)) return false;
  const process = messages.find((message) => message.id === `${pendingId}-process`);
  if (process?.role !== "process") return false;
  return process.request ? Boolean(process.request.trace?.entries.some((entry) => entry.kind === "routing" && entry.status === "running")) : true;
}
