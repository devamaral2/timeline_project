import { continuationTurnId, type RequestDto, type RequestTurnDto } from "@repo/contracts";
import { turnsOf } from "@/lib/agent-chat/chat-turns";
import { getRequest } from "@/lib/api/requests";

/** Quanto a tela espera o worker abrir o turno que continua a conversa; o pedido anulado nao abre nenhum. */
const CONTINUATION_TIMEOUT_MS = 120_000;

export interface ContinuationWait {
  pollMs: number;
  /** `false`: a tela saiu daquela conversa, ou ja mostra o turno. A espera acaba. */
  wanted(): boolean;
  /** Ha um turno andando: o da continuacao vem depois dele, e o prazo so conta quando ele acaba. */
  busy?(): boolean;
}

/**
 * Decididos os pedidos de aprovacao de uma execucao (ADR 0095), o worker abre um turno que continua a conversa: espera por
 * ele. Nada quando a espera deixa de interessar ou o prazo passa.
 */
export async function waitForContinuation(
  conversationId: string,
  askingRunId: string,
  { pollMs, wanted, busy = () => false }: ContinuationWait,
): Promise<{ view: RequestDto; turn: RequestTurnDto } | undefined> {
  const id = continuationTurnId(askingRunId);
  let deadline = Date.now() + CONTINUATION_TIMEOUT_MS;
  while (wanted() && Date.now() < deadline) {
    if (busy()) deadline = Date.now() + CONTINUATION_TIMEOUT_MS;
    else {
      try {
        const view = await getRequest(conversationId);
        const turn = turnsOf(view).find((candidate) => candidate.id === id);
        if (turn && wanted() && !busy()) return { view, turn };
      } catch {
        // Sem a leitura, tenta de novo ate o prazo.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return undefined;
}
