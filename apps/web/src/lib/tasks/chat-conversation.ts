import type { RequestDto, TurnResponderDto } from "@repo/contracts";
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

/** Um modelo que respondeu na conversa, pelo provedor dele; `hermes` quando quem o usou foi o Hermes. */
export type ConversationModel = Required<TurnResponderDto>;

/** O que distingue uma linha de modelo das outras. */
export function modelKey({ provider, model, hermes }: ConversationModel): string {
  return `${hermes ? "hermes/" : ""}${provider}/${model}`;
}

/**
 * Os modelos da conversa: cada combinação de Hermes (ou não), provedor e modelo uma vez, na ordem em que apareceu nos
 * turnos. O turno de que só se sabe o provedor fica de fora: provedor não é modelo.
 */
export function modelsOf(request: Pick<RequestDto, "turns">): ConversationModel[] {
  const seen = new Map<string, ConversationModel>();
  for (const { answeredBy } of request.turns ?? []) {
    if (!answeredBy?.model) continue;
    const { provider, model } = answeredBy;
    const hermes = Boolean(answeredBy.hermes);
    const key = modelKey({ provider, model, hermes });
    if (!seen.has(key)) seen.set(key, { provider, model, hermes });
  }
  return [...seen.values()];
}

/** Só a hora ("07:42") quando é hoje; de outro dia, com o dia ("ontem, 21:12"). */
export function momentOfDay(instant: string, now: Date): string {
  return dayKeyOf(instant) === dayKeyOf(now) ? formatTime(instant) : whenLabel(instant, now);
}
