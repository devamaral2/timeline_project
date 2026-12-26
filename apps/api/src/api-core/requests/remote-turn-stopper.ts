/**
 * Parar, pelo web, o turno de uma conversa `local-model` que o computador esta rodando (ADR 0093). `stopped`: a API fechou o turno e
 * mandou a ordem ao computador; `nothing`: nao havia turno aberto; `not_remote`: o turno nao foi pedido pelo web, e so o app do
 * computador o cancela (o 409 de sempre).
 */
export interface RemoteTurnStopper {
  stop(userId: string, conversationId: string): Promise<"stopped" | "nothing" | "not_remote">;
}

/** Sem a porta, nenhum turno local se cancela pela API. */
export const noRemoteTurnStopper: RemoteTurnStopper = { stop: async () => "not_remote" };
