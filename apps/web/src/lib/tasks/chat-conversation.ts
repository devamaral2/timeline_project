import type { RequestDto } from "@repo/contracts";
import { dayKeyOf, formatTime } from "@repo/timeline";
import { whenLabel } from "@/lib/notes/notes-model";
import { isOpenRequest } from "./agent-request-model";

/** O que o detalhe da tarefa `chat` mostra da conversa: o tamanho dela, o primeiro pedido e como ela anda. */
export interface ChatConversationView {
  turnCount: number;
  /** A primeira mensagem da pessoa, inteira. */
  firstText: string;
  firstAt: string;
  /** Quando o último turno terminou; `null` enquanto ele roda (a tela diz "agora"). */
  lastAt: string | null;
  /** O passo em curso do turno que roda; ausente com o turno terminado. */
  progress: string | undefined;
}

/**
 * A conversa vista pelo pedido que a API devolve (`kind: "chat"`): `turns` traz os turnos em ordem, e o topo do pedido
 * espelha o último. Sem `turns`, a conversa é um turno só, o próprio pedido.
 */
export function chatConversationOf(request: RequestDto): ChatConversationView {
  const open = isOpenRequest(request.status);
  const turns = request.turns ?? [];
  const first = turns[0];
  const last = turns[turns.length - 1];
  return {
    turnCount: Math.max(turns.length, 1),
    firstText: first?.text ?? request.text ?? request.title,
    firstAt: first?.createdAt ?? request.createdAt,
    lastAt: open ? null : (last?.finishedAt ?? request.updatedAt),
    progress: open ? request.progress : undefined,
  };
}

/** Só a hora ("07:42") quando é hoje; de outro dia, com o dia ("ontem, 21:12"). */
export function momentOfDay(instant: string, now: Date): string {
  return dayKeyOf(instant) === dayKeyOf(now) ? formatTime(instant) : whenLabel(instant, now);
}
