"use client";

import { useEffect, useSyncExternalStore } from "react";
import { clearArtifactCopies } from "@/lib/artifacts/artifact-copies";
import type { SessionUser } from "./auth-service";
import { setReadOnly } from "./read-only-store";
import { refreshSessionOutcome, type RefreshOutcome } from "./refresh-session";
import { EMPTY_JSON } from "./session-change";

export type { SessionUser };

export interface SessionState {
  user: SessionUser | null;
  /**
   * Se o servidor ja respondeu quem esta logado.
   *
   * `user: null` sozinho e ambiguo — significa tanto "ninguem entrou" quanto
   * "ainda estou perguntando". Quem le a API precisa da diferenca: pedir antes
   * da resposta e um 401 garantido, e mostrar "entre na sua conta" antes dela e
   * acusar de deslogado quem so esperou meio segundo.
   */
  ready: boolean;
  /**
   * Por que quem estava logado deixou de estar: `expired` quando a sessao acabou sem ele pedir, `signed_out` quando
   * ele saiu. Sem valor, ninguem tinha entrado.
   */
  ended?: "expired" | "signed_out";
}

export type SignInResult =
  | { ok: true; user: SessionUser }
  | { ok: false; reason: "invalid_credentials" | "rate_limited" | "unavailable" };

const INITIAL: SessionState = { user: null, ready: false };

let state: SessionState = INITIAL;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(next: SessionState): void {
  state = next;
  setReadOnly(next.user?.readOnly === true);
  for (const listener of listeners) listener();
}

function endSession(reason: "expired" | "signed_out"): void {
  clearArtifactCopies();
  // Quem abriu um link somente leitura nao tem conta: o link que deixou de valer nao e "sua sessao acabou".
  const ended = state.user ? (reason === "expired" && state.user.readOnly ? "signed_out" : reason) : state.ended;
  setState(ended ? { user: null, ready: true, ended } : { user: null, ready: true });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function fetchSessionUser(): Promise<Response> {
  return fetch("/api/session", { credentials: "same-origin", cache: "no-store" });
}

/**
 * Pergunta ao Next quem esta logado. O access token vive 15 minutos e o cookie
 * some com ele; um 401 aqui ainda pode ter um refresh valido por tras, entao a
 * sessao e renovada uma vez antes de concluir que ninguem entrou.
 */
export function loadSession(): Promise<void> {
  loading ??= (async () => {
    try {
      let response = await fetchSessionUser();
      let outcome: RefreshOutcome | null = null;
      if (response.status === 401) {
        outcome = await refreshSessionOutcome();
        if (outcome === "renewed") response = await fetchSessionUser();
      }
      if (response.ok) setState({ user: (await response.json()) as SessionUser, ready: true });
      // No meio do uso, so a recusa do refresh encerra a sessao: uma queda do apps/auth nao desloga ninguem.
      else if (!state.user || (outcome !== "unavailable" && response.status === 401)) endSession("expired");
    } catch {
      if (!state.user) setState(state.ended ? { user: null, ready: true, ended: state.ended } : { user: null, ready: true });
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export function useSessionState(): SessionState {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => INITIAL);

  useEffect(() => {
    if (!state.ready) void loadSession();
  }, []);

  return snapshot;
}

export function useCurrentUser(): SessionUser | null {
  return useSessionState().user;
}

export async function signIn(email: string, password: string): Promise<SignInResult> {
  let response: Response;
  try {
    response = await fetch("/api/session/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  if (response.ok) {
    const user = (await response.json()) as SessionUser;
    setState({ user, ready: true });
    return { ok: true, user };
  }
  if (response.status === 401 || response.status === 400) return { ok: false, reason: "invalid_credentials" };
  if (response.status === 429) return { ok: false, reason: "rate_limited" };
  return { ok: false, reason: "unavailable" };
}

export async function signOut(): Promise<void> {
  try {
    await fetch("/api/session/logout", { method: "POST", credentials: "same-origin", ...EMPTY_JSON });
  } finally {
    endSession("signed_out");
  }
}

/** Sai da visualizacao por link: apaga o cookie do visitante. */
export async function leaveSharedView(): Promise<void> {
  try {
    await fetch("/api/session/share", { method: "DELETE", credentials: "same-origin", ...EMPTY_JSON });
  } finally {
    endSession("signed_out");
  }
}

/** So para testes: volta ao estado de antes da primeira pergunta. */
export function resetSessionForTests(): void {
  loading = null;
  setState(INITIAL);
}
