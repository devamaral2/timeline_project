"use client";

import { ADMIN_ONLY_MODEL_CODE, FREE_LIMIT_REACHED_CODE, OPEN_RUN_LIMIT_CODE, SENSITIVE_DATA_CODE } from "@repo/contracts";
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
    /** O texto que a API escreveu para a pessoa; so as recusas de `SERVER_TEXT_REFUSALS` o trazem. */
    readonly userText?: string,
    /** A espera que a API pediu numa recusa 429 (em segundos), quando o corpo a traz. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * As recusas cujo `error` o servidor escreveu para a pessoa ler: o dado sensivel, o fim do uso gratis, o modelo so do
 * administrador e os pedidos demais em andamento.
 */
const SERVER_TEXT_REFUSALS: ReadonlySet<string> = new Set([SENSITIVE_DATA_CODE, FREE_LIMIT_REACHED_CODE, ADMIN_ONLY_MODEL_CODE, OPEN_RUN_LIMIT_CODE]);

/**
 * O `code` do corpo de uma recusa, o texto para a pessoa na de dado sensivel e a espera do 429; sem corpo JSON ou sem o
 * campo, nada.
 */
async function refusalBody(response: Response): Promise<{ code?: string; userText?: string; retryAfterSeconds?: number }> {
  try {
    const body = (await response.json()) as { code?: unknown; error?: unknown; retryAfterSeconds?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code : undefined;
    const retryAfterSeconds =
      typeof body?.retryAfterSeconds === "number" && Number.isFinite(body.retryAfterSeconds) && body.retryAfterSeconds > 0
        ? body.retryAfterSeconds
        : undefined;
    return { code, userText: code !== undefined && SERVER_TEXT_REFUSALS.has(code) && typeof body?.error === "string" ? body.error : undefined, retryAfterSeconds };
  } catch {
    return {};
  }
}

/**
 * Uma chamada a API do Nest. O cookie httpOnly é convertido em bearer pelo
 * proxy do Next; em caso de expiração, a sessão é renovada uma vez.
 */
export async function authedFetch<T>(path: string, init: RequestInit = {}, onHeaders?: (headers: Headers) => void): Promise<T> {
  const response = await sendWithSession(path, init);
  onHeaders?.(response.headers);

  // 304 so chega a quem mandou `If-None-Match`: nada mudou, e nao ha corpo.
  if (response.status === 304) return undefined as T;

  if (!response.ok) {
    const { code, userText, retryAfterSeconds } = await refusalBody(response);
    throw new ApiError(response.status, `${init.method ?? "GET"} ${path} -> ${response.status}`, code, userText, retryAfterSeconds);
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
