import type { ExternalWriteStatus } from "@repo/contracts";
import { SqliteWriteRequestStore } from "@repo/domain/persistence";
import { frameContent } from "@repo/runtime/content-frame";
import { promptOf } from "./commands";
import type { TurnContext } from "./destination";

/**
 * O pedido deste turno: o que a pessoa escreveu ou, na continuacao depois dos pedidos de aprovacao (ADR 0095), a instrucao do
 * produto e, a parte, o que aconteceu com cada um. Os resultados sao dado de fora: vao emoldurados (ADR 0080), a resposta do
 * servico passa pela conferencia de conteudo e marca a execucao (ADR 0082).
 */
export interface TurnRequest {
  text: string;
  /** O que nao e o pedido: vai antes dele, junto da conversa anterior. */
  results?: string;
}

const RESULTS_ORIGIN = "resultado dos pedidos de aprovação";

const CONTINUE_PROMPT =
  "A pessoa decidiu os pedidos de aprovação, e o que aconteceu com cada um está acima. Continue a partir daí o que ela tinha pedido: não repita o que já foi feito, não tente por outro caminho o que foi recusado ou falhou, e conte a ela o resultado.";

const OUTCOMES: Record<ExternalWriteStatus, string> = {
  done: "aprovado pela pessoa e feito",
  rejected: "recusado pela pessoa; nada foi enviado",
  failed: "aprovado pela pessoa, mas falhou",
  unknown: "resultado desconhecido, pode ou não ter valido; não repita, peça à pessoa que confira no serviço",
  expired: "não vale mais; nada foi enviado",
  pending: "ainda sem decisão",
  approved: "ainda sem desfecho",
  executing: "ainda sem desfecho",
};

export async function turnRequest(ctx: TurnContext): Promise<TurnRequest> {
  const { continues } = ctx.turn;
  if (!continues) return { text: promptOf(ctx.turn.text) };
  const requests = await new SqliteWriteRequestStore(ctx.domain.database).list(ctx.run.userId, { runId: continues });
  const details = requests.map((request) => request.detail).filter((detail) => detail !== undefined).join("\n");
  const withheld = details === "" ? undefined : await ctx.screenContent(details, { source: "mcp", tool: "escrita_aprovada" });
  if (details !== "" && !withheld) await ctx.store.runs.markOutsideRead(ctx.run.id);
  const lines = requests.map((request) => {
    const answer = request.detail && !withheld ? `\nResposta: ${request.detail}` : "";
    return `- ${request.card.action}: ${OUTCOMES[request.status]}.${answer}`;
  });
  if (withheld) lines.push(`A resposta do serviço ficou de fora. ${withheld}`);
  return { text: CONTINUE_PROMPT, results: frameContent(RESULTS_ORIGIN, lines.join("\n")) };
}
