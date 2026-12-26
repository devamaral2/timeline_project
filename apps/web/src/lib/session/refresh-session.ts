"use client";

import { EMPTY_JSON } from "./session-change";

/**
 * `rejected`: o apps/auth recusou o refresh (expirado, revogado ou ausente) e a sessao acabou. `unavailable`: o
 * apps/auth ou a rede falharam, e a sessao segue valendo para a proxima tentativa.
 */
export type RefreshOutcome = "renewed" | "rejected" | "unavailable";

let inFlight: Promise<RefreshOutcome> | null = null;

/**
 * Renova a sessao por POST /api/session/refresh. Devolve se deu certo.
 *
 * O apps/auth rotaciona o refresh token e trata a reapresentacao de um token ja
 * usado como roubo: derruba a sessao inteira. Por isso duas renovacoes nunca
 * podem sair com o mesmo cookie. Dentro da aba, chamadas simultaneas
 * compartilham a mesma promessa; entre abas, o Web Locks serializa — como o
 * cookie e um so para o navegador, a segunda aba ja envia o token novo.
 */
export async function refreshSession(): Promise<boolean> {
  return (await refreshSessionOutcome()) === "renewed";
}

/** Como `refreshSession`, mas diz por que nao renovou: so a recusa do refresh encerra a sessao. */
export function refreshSessionOutcome(): Promise<RefreshOutcome> {
  inFlight ??= withRefreshLock(async (): Promise<RefreshOutcome> => {
    const response = await fetch("/api/session/refresh", { method: "POST", credentials: "same-origin", ...EMPTY_JSON });
    if (response.ok) return "renewed";
    return response.status === 401 ? "rejected" : "unavailable";
  })
    .catch((): RefreshOutcome => "unavailable")
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

async function withRefreshLock(run: () => Promise<RefreshOutcome>): Promise<RefreshOutcome> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return run();
  // A tipagem do lib.dom embrulha a promessa do callback duas vezes; o await achata.
  return (await locks.request("braid-session-refresh", run)) as RefreshOutcome;
}
