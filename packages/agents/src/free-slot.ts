/**
 * A vaga gratis no fim de uma execucao (spec #436, ADR 0068): volta ou fica gasta. Esta e a **unica** classificacao, para
 * qualquer tipo de pedido; quem a grava e `refundFreeSlotIn` (`usage-repository.ts`), na transacao que encerra a execucao.
 * Sem o pi e sem o banco.
 */

/** O worker nao tem a chave ou o modelo do app. */
export const FREE_UNAVAILABLE_CODE = "free_unavailable";
/** O teto de passos de um pedido gratis. */
export const FREE_STEP_LIMIT_CODE = "free_step_limit";
/** O erro do job que a infraestrutura interrompeu vezes demais. */
export const TOO_MANY_INTERRUPTIONS = "Too many interruptions";

/** O erro do teto de turnos do agente (`runAgent`): tambem e um teto de passos. */
export const turnLimitMessage = (turns: number) => `The run reached the limit of ${turns} turns`;
const TURN_LIMIT = /^The run reached the limit of \d+ turns$/;

/**
 * Os codigos (o `codigo:` no comeco do erro) que **gastam** a vaga: a falha e do pedido ou e o teto dele. Um codigo novo
 * que deva gastar entra aqui; sem isso a vaga volta e o motivo vai ao log.
 */
const SPENDING_CODES: ReadonlySet<string> = new Set(["sensitive_data", "prompt_injection", FREE_STEP_LIMIT_CODE]);
/**
 * Os codigos ja conhecidos que **devolvem**, sem aviso: as falhas nossas e o `invalid_input` (o texto grande demais, recusado
 * antes de qualquer modelo; nao e dado sensivel).
 */
const RETURNING_CODES: ReadonlySet<string> = new Set([FREE_UNAVAILABLE_CODE, "empty", "query_rejected", "invalid_input", "content_unverified"]);

/** Como a execucao acabou, visto por quem a encerra. */
export interface RunEnd {
  status: "succeeded" | "failed" | "cancelled";
  error?: string | null;
  /**
   * A falha veio depois de esgotadas as novas tentativas ou as interrupcoes, ou do varredor que nao teve sinal dela: e
   * nossa e ja conhecida (o provedor, o prazo, a queda).
   */
  exhausted?: boolean;
}

export interface FreeSlotVerdict {
  refund: boolean;
  /** A vaga volta por um motivo que ninguem classificou: o codigo dele, ou `sem codigo`. Nunca o texto do erro. */
  unclassified?: string;
}

/**
 * `steps` sao as chamadas ao modelo do agente gravadas no registro: e por elas que o cancelamento sabe se veio antes da
 * primeira. Um tipo de pedido que chama o modelo do app sem `takeStep` sempre parece cancelado antes.
 */
export function freeSlotVerdict(end: RunEnd & { steps: number }): FreeSlotVerdict {
  if (end.status === "succeeded") return { refund: false };
  if (end.status === "cancelled") return { refund: end.steps === 0 };
  const error = end.error ?? "";
  const code = /^([a-z][a-z0-9_]*):/.exec(error)?.[1];
  if ((code !== undefined && SPENDING_CODES.has(code)) || TURN_LIMIT.test(error)) return { refund: false };
  if (end.exhausted || error.startsWith(TOO_MANY_INTERRUPTIONS) || (code !== undefined && RETURNING_CODES.has(code))) return { refund: true };
  return { refund: true, unclassified: code ?? "sem codigo" };
}

/**
 * A transcricao (spec #436, ADR 0068): a vaga e do pedido, e so fica gasta com o documento pronto. A formatacao nao tem
 * registro proprio: os passos dela (as chamadas ao modelo do app, gravadas **antes** de cada uma sair) ficam no registro da
 * transcricao. O pedido que acaba sem documento devolve a vaga (falha, recusa, queda, varredor), menos o cancelamento da
 * pessoa depois de o modelo do app ter sido chamado: aquela chamada ja foi paga, e o cancelamento nao pode ser um jeito de
 * gastar o dinheiro do app sem gastar o limite (a mesma regra do chat).
 */
export function transcriptionSlotVerdict(end: RunEnd & { steps: number }): FreeSlotVerdict {
  if (end.status === "succeeded") return { refund: false };
  if (end.status === "cancelled") return { refund: end.steps === 0 };
  return { refund: true };
}
