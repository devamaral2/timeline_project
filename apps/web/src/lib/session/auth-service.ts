import type { AccessKeySummary, CreatedAccessKey } from "@repo/contracts/access-key";
import type { SessionTokens } from "./session-cookies";

const AUTH_REQUEST_TIMEOUT_MS = 5_000;

export interface SessionUser {
  userId: string;
  name: string;
  email: string | null;
  /** Visitante com o link da agenda: o usuario e o dono do link, e nada se cria, edita ou apaga. */
  readOnly?: boolean;
}

export interface ShareLinkStatus {
  link: { createdAt: string } | null;
}

export interface CreatedShareLink {
  token: string;
  createdAt: string;
}

/** `code` e o motivo que o apps/auth escreveu numa recusa, quando escreveu um. */
export type AuthResult<T> = { ok: true; data: T } | { ok: false; status: number; retryAfter?: string | null; code?: string };

function logAuthFailure(failure: {
  path: string;
  url: string;
  status?: number;
  authCorrelationId?: string;
  code?: string;
  error?: { name: string; message: string } | string;
}): void {
  // Nunca registre init.body ou headers: login/refresh carregam credenciais.
  console.error("[AuthServiceClient] request failed", failure);
}

async function safeFailureCode(response: Response): Promise<string | undefined> {
  if (!response.headers.get("content-type")?.includes("application/json")) return undefined;
  try {
    const body = (await response.json()) as unknown;
    if (typeof body === "object" && body !== null && "code" in body && typeof body.code === "string") {
      return body.code;
    }
  } catch {
    // O status, o correlation id e a falha de transporte continuam no log.
  }
  return undefined;
}

function authServiceUrl(): string {
  return process.env.AUTH_SERVICE_URL ?? "http://127.0.0.1:3002";
}

async function callAuth<T>(path: string, init: RequestInit, parse: (response: Response) => Promise<T>): Promise<AuthResult<T>> {
  const baseUrl = authServiceUrl();
  const url = `${baseUrl}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    logAuthFailure({
      path,
      url,
      error: error instanceof Error ? { name: error.name, message: error.message } : String(error),
    });
    return { ok: false, status: 503 };
  }
  if (!response.ok) {
    const code = await safeFailureCode(response);
    logAuthFailure({
      path,
      url,
      status: response.status,
      authCorrelationId: response.headers.get("x-correlation-id") ?? undefined,
      code,
    });
    return { ok: false, status: response.status, retryAfter: response.headers.get("retry-after"), code };
  }
  try {
    return { ok: true, data: await parse(response) };
  } catch (error) {
    logAuthFailure({
      path,
      url,
      status: response.status,
      authCorrelationId: response.headers.get("x-correlation-id") ?? undefined,
      error: error instanceof Error ? { name: error.name, message: error.message } : String(error),
    });
    return { ok: false, status: 502 };
  }
}

function jsonBody(body: unknown): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export function login(email: string, password: string): Promise<AuthResult<SessionTokens>> {
  return callAuth("/auth/login", jsonBody({ email, password }), (response) => response.json());
}

export function refresh(refreshToken: string): Promise<AuthResult<SessionTokens>> {
  return callAuth("/auth/token/refresh", jsonBody({ refreshToken }), (response) => response.json());
}

export function logout(refreshToken: string): Promise<AuthResult<void>> {
  return callAuth("/auth/logout", jsonBody({ refreshToken }), async () => undefined);
}

export function me(accessToken: string): Promise<AuthResult<SessionUser>> {
  return callAuth(
    "/auth/me",
    { method: "GET", headers: { authorization: `Bearer ${accessToken}` } },
    async (response) => {
      const body = (await response.json()) as SessionUser;
      return { userId: body.userId, name: body.name, email: body.email };
    },
  );
}

/** Os corpos do convite vao como a tela os mandou: quem os valida e o auth. */
export function inspectInvite(body: unknown): Promise<AuthResult<unknown>> {
  return callAuth("/auth/invites/inspect", jsonBody(body), (response) => response.json());
}

export function acceptInvite(body: unknown): Promise<AuthResult<unknown>> {
  return callAuth("/auth/invites/accept", jsonBody(body), (response) => response.json());
}

const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` });

export function resolveShareLink(token: string): Promise<AuthResult<{ userId: string; name: string }>> {
  return callAuth("/auth/share-link/resolve", jsonBody({ token }), (response) => response.json());
}

export function shareLinkStatus(accessToken: string): Promise<AuthResult<ShareLinkStatus>> {
  return callAuth("/auth/share-link", { method: "GET", headers: bearer(accessToken) }, (response) => response.json());
}

export function createShareLink(accessToken: string): Promise<AuthResult<CreatedShareLink>> {
  return callAuth("/auth/share-link", { method: "POST", headers: bearer(accessToken) }, (response) => response.json());
}

export function revokeShareLink(accessToken: string): Promise<AuthResult<void>> {
  return callAuth("/auth/share-link", { method: "DELETE", headers: bearer(accessToken) }, async () => undefined);
}

const ACCESS_KEYS = "/auth/access-keys";

export function listAccessKeys(accessToken: string): Promise<AuthResult<{ keys: AccessKeySummary[] }>> {
  return callAuth(ACCESS_KEYS, { method: "GET", headers: bearer(accessToken) }, (response) => response.json());
}

/** `body` e o JSON do navegador, como veio: quem o valida e o auth. */
export function createAccessKey(accessToken: string, body: string): Promise<AuthResult<CreatedAccessKey>> {
  const init = { method: "POST", headers: { ...bearer(accessToken), "content-type": "application/json" }, body };
  return callAuth(ACCESS_KEYS, init, (response) => response.json());
}

export function revokeAccessKey(accessToken: string, id: string): Promise<AuthResult<void>> {
  return callAuth(`${ACCESS_KEYS}/${id}`, { method: "DELETE", headers: bearer(accessToken) }, async () => undefined);
}
