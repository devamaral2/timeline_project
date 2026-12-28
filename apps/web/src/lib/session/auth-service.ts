import type { AccessKeySummary, CreatedAccessKey } from "@repo/contracts/access-key";
import { MACHINE_PAIRINGS_PATH, type MachinePairingDto } from "@repo/contracts/device-key";
import type { SessionTokens } from "./session-cookies";

const AUTH_REQUEST_TIMEOUT_MS = 5_000;
/**
 * O endereco de quem chamou o web, escrito pela Cloudflare na borda. O auth limita e registra por ele, e so o aceita de um
 * proxy de confianca (ADR 0083): sem este repasse, todo mundo teria o endereco do web.
 */
const CLIENT_ADDRESS_HEADER = "cf-connecting-ip";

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

/** `from` sao os headers do pedido que chegou ao web, de quem a chamada ao auth fala. */
async function callAuth<T>(path: string, init: RequestInit, parse: (response: Response) => Promise<T>, from?: Headers): Promise<AuthResult<T>> {
  const address = from?.get(CLIENT_ADDRESS_HEADER);
  const headers = address ? { ...(init.headers as Record<string, string> | undefined), [CLIENT_ADDRESS_HEADER]: address } : init.headers;
  const baseUrl = authServiceUrl();
  const url = `${baseUrl}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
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

export function login(email: string, password: string, from: Headers): Promise<AuthResult<SessionTokens>> {
  return callAuth("/auth/login", jsonBody({ email, password }), (response) => response.json(), from);
}

export function refresh(refreshToken: string, from: Headers): Promise<AuthResult<SessionTokens>> {
  return callAuth("/auth/token/refresh", jsonBody({ refreshToken }), (response) => response.json(), from);
}

export function logout(refreshToken: string, from: Headers): Promise<AuthResult<void>> {
  return callAuth("/auth/logout", jsonBody({ refreshToken }), async () => undefined, from);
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
export function inspectInvite(body: unknown, from: Headers): Promise<AuthResult<unknown>> {
  return callAuth("/auth/invites/inspect", jsonBody(body), (response) => response.json(), from);
}

export function acceptInvite(body: unknown, from: Headers): Promise<AuthResult<unknown>> {
  return callAuth("/auth/invites/accept", jsonBody(body), (response) => response.json(), from);
}

const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` });

export function resolveShareLink(token: string, from: Headers): Promise<AuthResult<{ userId: string; name: string }>> {
  return callAuth("/auth/share-link/resolve", jsonBody({ token }), (response) => response.json(), from);
}

export function shareLinkStatus(accessToken: string): Promise<AuthResult<ShareLinkStatus>> {
  return callAuth("/auth/share-link", { method: "GET", headers: bearer(accessToken) }, (response) => response.json());
}

export function createShareLink(accessToken: string, from: Headers): Promise<AuthResult<CreatedShareLink>> {
  return callAuth("/auth/share-link", { method: "POST", headers: bearer(accessToken) }, (response) => response.json(), from);
}

export function revokeShareLink(accessToken: string, from: Headers): Promise<AuthResult<void>> {
  return callAuth("/auth/share-link", { method: "DELETE", headers: bearer(accessToken) }, async () => undefined, from);
}

export function createMachinePairing(accessToken: string, from: Headers): Promise<AuthResult<MachinePairingDto>> {
  return callAuth(MACHINE_PAIRINGS_PATH, { method: "POST", headers: bearer(accessToken) }, (response) => response.json(), from);
}

const ACCESS_KEYS = "/auth/access-keys";

export function listAccessKeys(accessToken: string): Promise<AuthResult<{ keys: AccessKeySummary[] }>> {
  return callAuth(ACCESS_KEYS, { method: "GET", headers: bearer(accessToken) }, (response) => response.json());
}

/** `body` e o JSON do navegador: quem o valida e o auth. */
export function createAccessKey(accessToken: string, body: string, from: Headers): Promise<AuthResult<CreatedAccessKey>> {
  const init = { method: "POST", headers: { ...bearer(accessToken), "content-type": "application/json" }, body };
  return callAuth(ACCESS_KEYS, init, (response) => response.json(), from);
}

export function revokeAccessKey(accessToken: string, id: string, from: Headers): Promise<AuthResult<void>> {
  return callAuth(`${ACCESS_KEYS}/${id}`, { method: "DELETE", headers: bearer(accessToken) }, async () => undefined, from);
}
