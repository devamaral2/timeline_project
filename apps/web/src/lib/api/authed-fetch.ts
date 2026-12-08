"use client";

import { isReadOnly } from "@/lib/session/read-only-store";
import { refreshSessionOutcome } from "@/lib/session/refresh-session";
import { loadSession } from "@/lib/session/use-session";

/**
 * O status que a resposta trouxe. Quem chama precisa distinguir "sua sessao
 * acabou" de "o servidor caiu", e a mensagem de erro nao serve para isso.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** O `code` do corpo, quando a API manda um para separar recusas de mesmo status. */
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** O `code` do corpo de uma recusa; sem corpo JSON ou sem o campo, nada. */
async function refusalCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { code?: unknown } | null;
    return typeof body?.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Uma chamada a API do Nest. O cookie httpOnly é convertido em bearer pelo
 * proxy do Next; em caso de expiração, a sessão é renovada uma vez.
 */
export async function authedFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await sendWithSession(path, init);

  // 304 so chega a quem mandou `If-None-Match`: nada mudou, e nao ha corpo.
  if (response.status === 304) return undefined as T;

  if (!response.ok) {
    throw new ApiError(response.status, `${init.method ?? "GET"} ${path} -> ${response.status}`, await refusalCode(response));
  }

  // PATCH e DELETE respondem 204: nao ha corpo para ler, e `json()` quebraria.
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function sendWithSession(path: string, init: RequestInit = {}): Promise<Response> {
  const send = () => fetch(path, { ...init, credentials: "same-origin" });
  const response = await send();
  if (response.status !== 401) return response;
  const outcome = await refreshSessionOutcome();
  if (outcome !== "renewed") {
    // O refresh recusado e uma sessao que acabou no meio do uso; para o visitante, um 401 e o link que deixou de
    // valer (a sessao o encerra sem o aviso de "sessao acabou", que e para quem tem conta). Auth fora do ar nao
    // encerra nada.
    if (outcome === "rejected" || isReadOnly()) void loadSession();
    return response;
  }
  return send();
}
