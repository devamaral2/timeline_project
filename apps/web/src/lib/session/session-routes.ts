import { NextResponse, type NextRequest } from "next/server";
import { gatewayPublicUrl, mcpPublicUrl } from "@/lib/access-keys/mcp-url";
import * as authService from "./auth-service";
import { sessionChange } from "./session-guard";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  SHARE_TOKEN_COOKIE,
  clearSessionCookies,
  clearShareCookie,
  setSessionCookies,
  setShareCookie,
} from "./session-cookies";

/**
 * As rotas de `/api/session/*`. Vivem aqui, e nao nos `route.ts`, para que os
 * testes chamem as funcoes sem subir o Next.
 *
 * O corpo das respostas nunca carrega token: o navegador so recebe o usuario
 * e os cookies httpOnly.
 */

function failure(status: number, retryAfter?: string | null): NextResponse {
  const response = NextResponse.json({ code: codeFor(status) }, { status });
  if (retryAfter) response.headers.set("retry-after", retryAfter);
  return response;
}

function codeFor(status: number): string {
  if (status === 401) return "invalid_credentials";
  if (status === 429) return "rate_limited";
  if (status === 503) return "service_unavailable";
  return "session_error";
}

/** 4xx do apps/auth que nao sao 401/429 viram 400; 5xx viram 503. */
function normalizeStatus(status: number): number {
  if (status === 401 || status === 429) return status;
  if (status >= 500) return 503;
  return 400;
}

export async function getSession(request: NextRequest): Promise<NextResponse> {
  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  if (!accessToken) {
    // Com um refresh guardado ainda ha uma conta por tras: o 401 faz o cliente renovar antes de qualquer outra coisa.
    const shareToken = request.cookies.get(SHARE_TOKEN_COOKIE)?.value;
    if (!shareToken || request.cookies.get(REFRESH_TOKEN_COOKIE)?.value) return failure(401);
    return getSharedSession(shareToken, request.headers);
  }

  const result = await authService.me(accessToken);
  if (!result.ok) return failure(result.status === 401 || result.status === 403 ? 401 : normalizeStatus(result.status));
  return NextResponse.json(result.data);
}

/** A sessao de quem visita pelo link da agenda: o dono do link, marcado como somente leitura. */
async function getSharedSession(shareToken: string, from: Headers): Promise<NextResponse> {
  const owner = await authService.resolveShareLink(shareToken, from);
  if (!owner.ok) {
    const response = failure(normalizeStatus(owner.status), owner.retryAfter);
    if (owner.status === 401) clearShareCookie(response);
    return response;
  }
  return NextResponse.json(visitorOf(owner.data));
}

function visitorOf(owner: { userId: string; name: string }): authService.SessionUser {
  return { userId: owner.userId, name: owner.name, email: null, readOnly: true };
}

/** Troca o segredo do link pelo cookie do visitante. Quem esta numa conta continua nela. */
export const postShare = sessionChange(async (request, body) => {
  if (request.cookies.get(ACCESS_TOKEN_COOKIE)?.value || request.cookies.get(REFRESH_TOKEN_COOKIE)?.value) {
    return NextResponse.json({ code: "signed_in" }, { status: 409 });
  }
  const { token } = (body ?? {}) as { token?: unknown };
  if (typeof token !== "string" || !token || token.length > 1024) return failure(400);

  const owner = await authService.resolveShareLink(token, request.headers);
  if (!owner.ok) return failure(normalizeStatus(owner.status), owner.retryAfter);

  const response = NextResponse.json(visitorOf(owner.data));
  setShareCookie(response, token);
  return response;
});

export const deleteShare = sessionChange(async () => {
  const response = new NextResponse(null, { status: 204 });
  clearShareCookie(response);
  return response;
});

/** O aceite de convite, antes de haver conta. Um 422 chega com o motivo, que a tela escreve para a pessoa. */
function relayInvite(result: authService.AuthResult<unknown>): NextResponse {
  if (result.ok) return NextResponse.json(result.data, { status: 201 });
  if (result.status === 422 && result.code) return NextResponse.json({ code: result.code }, { status: 422 });
  return failure(normalizeStatus(result.status), result.retryAfter);
}

export const postInviteInspect = sessionChange(async (request, body) => relayInvite(await authService.inspectInvite(body, request.headers)));

export const postInviteAccept = sessionChange(async (request, body) => relayInvite(await authService.acceptInvite(body, request.headers)));

/** Uma rota do proprio usuario. O 401 sem access token faz o cliente renovar a sessao e repetir. */
async function withAccessToken<T>(
  request: NextRequest,
  run: (accessToken: string) => Promise<authService.AuthResult<T>>,
  respond: (data: T) => NextResponse,
): Promise<NextResponse> {
  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  if (!accessToken) return failure(401);
  const result = await run(accessToken);
  return result.ok ? respond(result.data) : failure(normalizeStatus(result.status), result.retryAfter);
}

/** Resposta que carrega chave de acesso (ou a lista delas): nada a guarda em cache. */
function privately(response: NextResponse): NextResponse {
  response.headers.set("cache-control", "no-store");
  return response;
}

export function getAccessKeys(request: NextRequest): Promise<NextResponse> {
  return withAccessToken(request, authService.listAccessKeys, ({ keys }) => privately(NextResponse.json({ keys, mcpUrl: mcpPublicUrl() })));
}

export const postAccessKey = sessionChange((request, body) =>
  withAccessToken(
    request,
    (accessToken) => authService.createAccessKey(accessToken, JSON.stringify(body), request.headers),
    (data) => privately(NextResponse.json(data, { status: 201 })),
  ),
);

/** O codigo que poe o programa dos modelos locais de um computador na conta (ADR 0100) e o endereco com que ele fala. */
export const postLocalModelsPairing = sessionChange(async (request) => {
  const gateway = gatewayPublicUrl();
  if (!gateway) return failure(503);
  return withAccessToken(
    request,
    (accessToken) => authService.createMachinePairing(accessToken, request.headers),
    (data) => privately(NextResponse.json({ ...data, gateway }, { status: 201 })),
  );
});

/** O id vai na query: uma rota dinamica aqui seria engolida pelo rewrite de `/api/*` (next.config). */
export const deleteAccessKey = sessionChange(async (request) => {
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return failure(400);
  return withAccessToken(
    request,
    (accessToken) => authService.revokeAccessKey(accessToken, id, request.headers),
    () => new NextResponse(null, { status: 204 }),
  );
});

export function getShareLink(request: NextRequest): Promise<NextResponse> {
  return withAccessToken(request, authService.shareLinkStatus, (data) => NextResponse.json(data));
}

export const postShareLink = sessionChange((request) =>
  withAccessToken(
    request,
    (accessToken) => authService.createShareLink(accessToken, request.headers),
    (data) => NextResponse.json(data, { status: 201 }),
  ),
);

export const deleteShareLink = sessionChange((request) =>
  withAccessToken(
    request,
    (accessToken) => authService.revokeShareLink(accessToken, request.headers),
    () => new NextResponse(null, { status: 204 }),
  ),
);

export const postLogin = sessionChange(async (request, body) => {
  const { email, password } = (body ?? {}) as { email?: unknown; password?: unknown };
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) return failure(400);

  const login = await authService.login(email, password, request.headers);
  if (!login.ok) return failure(normalizeStatus(login.status), login.retryAfter);

  const user = await authService.me(login.data.accessToken);
  if (!user.ok) return failure(503);

  const response = NextResponse.json(user.data);
  setSessionCookies(response, login.data);
  return response;
});

export const postRefresh = sessionChange(
  async (request) => {
    const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;
    if (!refreshToken) return failure(401);

    const refreshed = await authService.refresh(refreshToken, request.headers);
    if (!refreshed.ok) {
      // Um refresh recusado (expirado, revogado ou reusado) encerra a sessao do
      // navegador. Uma queda do apps/auth nao: os cookies continuam para a
      // proxima tentativa.
      const response = failure(normalizeStatus(refreshed.status), refreshed.retryAfter);
      if (refreshed.status === 401) clearSessionCookies(response);
      return response;
    }

    const response = new NextResponse(null, { status: 204 });
    setSessionCookies(response, refreshed.data);
    return response;
  },
  { extension: true },
);

export const postLogout = sessionChange(async (request) => {
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;
  // O logout do apps/auth e idempotente; mesmo com ele fora do ar o navegador
  // sai da sessao.
  if (refreshToken) await authService.logout(refreshToken, request.headers);

  const response = new NextResponse(null, { status: 204 });
  clearSessionCookies(response);
  return response;
});
