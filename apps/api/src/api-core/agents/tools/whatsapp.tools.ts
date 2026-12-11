import { z } from "zod";
import type { WhatsAppReader } from "../../whatsapp/whatsapp-reader";
import type { AgentTool, AgentToolContext, AgentToolResult } from "../agent-tool";

/**
 * As ferramentas de leitura do WhatsApp dos agentes pi (spec #321, ticket #333, ADR 0038). As duas so do dono das
 * integracoes: o perfil de outra pessoa nasce sem elas, mesmo que as liste. Elas falam so com a porta `WhatsAppReader`
 * (o que a ponte guardou), nunca com a Baileys, e nenhuma envia, responde ou apaga mensagem. A ferramenta que guarda o
 * resumo e `save_whatsapp_summary` (`agenda-writes.tools.ts`).
 */

/** O texto de cada mensagem que volta ao agente: o texto volta para o modelo e tem teto. */
export const WHATSAPP_MESSAGE_MAX_CHARS = 1_000;
const HOURS_MAX = 24 * 30;

const sinceHours = z.number().int().min(1).max(HOURS_MAX).optional()
  .describe("Só as mensagens das últimas N horas. Use 24 para o resumo do dia; sem ele, tudo o que a ponte guardou (os últimos dias).");

const listInput = z.object({
  sinceHours,
  limit: z.number().int().min(1).max(200).optional().describe("No máximo 200 conversas; omita para 100."),
});
const readInput = z.object({
  chatId: z.string().trim().min(1).describe("O `id` de uma conversa de list_whatsapp_chats."),
  sinceHours,
  limit: z.number().int().min(1).max(500).optional().describe("As últimas N mensagens, no máximo 500; omita para 200."),
});

function sinceOf(hours: number | undefined, context: AgentToolContext): Date | undefined {
  return hours === undefined ? undefined : new Date(context.task.now.getTime() - hours * 3_600_000);
}

function failure(error: unknown): AgentToolResult {
  const reason = error instanceof Error ? error.message : String(error);
  return { failed: true, text: `A leitura do WhatsApp falhou agora: ${reason}. Siga sem ela e diga isso à pessoa.` };
}

/** `list_whatsapp_chats`: as conversas do periodo, da mais recente, com o link de quem tem numero. */
export function listWhatsAppChatsTool(reader: WhatsAppReader): AgentTool<z.infer<typeof listInput>> {
  return {
    name: "list_whatsapp_chats", writes: false, ownerOnly: true,
    description: [
      "Lista as conversas do WhatsApp do dono que a ponte guardou (só leitura), da mais recente para a mais antiga: `id`, nome, tipo (direta ou grupo), hora da última mensagem, quantas mensagens há no período e, nas conversas diretas, o link `https://wa.me/<número>` para abri-la.",
      "A ponte guarda só os últimos dias, e só texto (mídia vira uma marca como `[imagem]`). Para o conteúdo, use read_whatsapp_chat. Não envia mensagem.",
    ].join("\n"),
    input: listInput,
    async execute({ sinceHours: hours, limit }, context) {
      try {
        const since = sinceOf(hours, context);
        const chats = await reader.listChats({ ...(since ? { since } : {}), ...(limit ? { limit } : {}) });
        return {
          text: JSON.stringify({
            chats: chats.map((chat) => ({
              id: chat.id, name: chat.name, kind: chat.kind, lastMessageAt: chat.lastMessageAt.toISOString(),
              messageCount: chat.messageCount, link: chat.link ?? null,
            })),
          }),
        };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** `read_whatsapp_chat`: as mensagens de uma conversa, em ordem cronologica. */
export function readWhatsAppChatTool(reader: WhatsAppReader): AgentTool<z.infer<typeof readInput>> {
  return {
    name: "read_whatsapp_chat", writes: false, ownerOnly: true,
    description: [
      "Lê as mensagens de UMA conversa do WhatsApp do dono pelo `id` (de list_whatsapp_chats), da mais antiga para a mais recente: hora, quem escreveu (`fromMe` é o próprio dono) e o texto.",
      "Resuma sempre a partir das mensagens, nunca pelo nome da conversa. Só leitura: não envia nem responde.",
    ].join("\n"),
    input: readInput,
    async execute({ chatId, sinceHours: hours, limit }, context) {
      try {
        const since = sinceOf(hours, context);
        const found = await reader.readChat({ chatId, ...(since ? { since } : {}), ...(limit ? { limit } : {}) });
        if (!found) return { failed: true, text: "A ponte não guardou nenhuma mensagem dessa conversa no período. Siga para a próxima." };
        const { chat, messages } = found;
        return {
          text: JSON.stringify({
            chat: { id: chat.id, name: chat.name, kind: chat.kind, link: chat.link ?? null },
            messages: messages.map((message) => ({
              at: message.at.toISOString(), fromMe: message.fromMe, sender: message.sender,
              text: message.text.length > WHATSAPP_MESSAGE_MAX_CHARS ? `${message.text.slice(0, WHATSAPP_MESSAGE_MAX_CHARS)}…` : message.text,
            })),
          }),
        };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** As duas ferramentas de leitura do WhatsApp, na ordem em que o perfil as lista. */
export function whatsAppReadTools(reader: WhatsAppReader): AgentTool[] {
  return [listWhatsAppChatsTool(reader), readWhatsAppChatTool(reader)] as unknown as AgentTool[];
}
