import { dayKeyOf, formatTime, shortDate } from "@repo/timeline";
import type { AgentChatMessage } from "./use-agent-chat";

/** O silêncio mínimo, desde a fala anterior da pessoa, para a fala seguinte voltar a mostrar a hora. */
const GAP_MS = 10 * 60 * 1000;

/**
 * A linha que vai em cima de cada fala da pessoa ("07:42 · você"), só nas falas que a merecem: a primeira da conversa e
 * a enviada 10 minutos ou mais depois da fala anterior da pessoa (a resposta do assistente não conta). Se a anterior
 * foi em outro dia, a linha leva a data curta ("21 nov, 07:30 · você"). Falas sem hora conhecida ficam sem linha e não
 * contam como anterior. O mapa vai do id da fala ao texto; falas sem linha não entram.
 */
export function userMessageMeta(messages: readonly AgentChatMessage[]): Map<string, string> {
  const meta = new Map<string, string>();
  let previous: string | null = null;
  for (const message of messages) {
    if (message.role !== "user" || !message.at) continue;
    const time = formatTime(message.at);
    if (previous === null) {
      meta.set(message.id, `${time} · você`);
    } else if (new Date(message.at).getTime() - new Date(previous).getTime() >= GAP_MS) {
      const day = dayKeyOf(message.at);
      const date = day === dayKeyOf(previous) ? "" : `${shortDate(day).toLowerCase()}, `;
      meta.set(message.id, `${date}${time} · você`);
    }
    previous = message.at;
  }
  return meta;
}
