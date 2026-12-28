import { CREDENTIALS, type Credential } from "@repo/contracts/access-key";
import { DEPLOY_REPORT_PERMISSION, type DEVICE_PERMISSIONS, LOCAL_MODELS_PERMISSION, TRANSCRIPTION_WORK_PERMISSION } from "@repo/contracts/device-key";
import { type AuthBadgeClaims, type AuthPublicKeys, BADGE_HEADER, verifyAuthBadge } from "@repo/runtime/auth-badge";
import { HttpError } from "../../common/http-errors";
import type { ApiAuthentication } from "../api-route";
import type { AuthenticatedUser } from "./authenticated-user";

/** Um valor de header como o Node o entrega: string, lista (repetido) ou ausente. */
export type HeaderValue = string | string[] | undefined;

function first(value: HeaderValue): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Le um header pelo nome, sem depender do framework (Fastify ja entrega minusculo). */
export function headerReader(headers: Readonly<Record<string, HeaderValue>>) {
  return (name: string): string | undefined => first(headers[name.toLowerCase()]);
}

/** O pedido como a API o recebeu: o metodo e o alvo cru (caminho com a query) que o cracha tem de cobrir. */
export interface ReceivedRequest {
  method: string;
  url: string;
  headers: Readonly<Record<string, HeaderValue>>;
}

/**
 * Confere o cracha que o auth assina em cada pedido que repassa (ADR 0070) e devolve o que ele afirma. Nenhum outro cabecalho conta
 * para quem pede: sem cracha, com cracha que nao fecha com a chave do auth, vencido, de outro servico, de outro metodo ou de outro
 * caminho, a resposta e 401, tambem quando as chaves do auth nao puderam ser lidas (falha fechada).
 */
export async function verifyBadge(request: ReceivedRequest, keys: AuthPublicKeys, now?: () => number): Promise<AuthBadgeClaims> {
  const token = headerReader(request.headers)(BADGE_HEADER);
  const claims = token ? await verifyAuthBadge(token, { keys, audience: "api", method: request.method, path: request.url, now: now?.() }) : undefined;
  if (!claims) throw new HttpError(401, "Unauthorized");
  return claims;
}

/** Quem pede, como o cracha o diz. Uma credencial que a API nao conhece nunca vira sessao comum. */
export function identityOf(claims: AuthBadgeClaims): AuthenticatedUser {
  if (!(CREDENTIALS as readonly string[]).includes(claims.credential)) throw new HttpError(403, "Forbidden");
  const credential = claims.credential as Credential;
  return {
    userId: claims.userId,
    credential,
    ...(claims.sessionId ? { sessionId: claims.sessionId } : {}),
    ...(claims.runId ? { runId: claims.runId } : {}),
    // O papel (#488) so vale numa sessao: chave, link e dispositivo nunca sao administradores.
    ...(claims.admin && credential === "session" ? { admin: true } : {}),
    ...(credential === "share-link" ? { shared: true } : {}),
    ...(claims.permission ? { permissions: [claims.permission] } : {}),
  };
}

/** A permissao que cada entrada de servico local exige; a entrada da sessao nao esta aqui. */
const DEVICE_PERMISSION_OF: Partial<Record<ApiAuthentication, (typeof DEVICE_PERMISSIONS)[number]>> = {
  "transcription-device-key": TRANSCRIPTION_WORK_PERMISSION,
  "deploy-device-key": DEPLOY_REPORT_PERMISSION,
  "local-models-device-key": LOCAL_MODELS_PERMISSION,
};

/** A identidade do cracha com a permissao exclusiva de um servico local: a chave de outro servico e 403. */
function authenticateDevice(permission: (typeof DEVICE_PERMISSIONS)[number], actor: AuthenticatedUser): AuthenticatedUser {
  if (!actor.permissions?.includes(permission)) throw new HttpError(403, "Forbidden");
  return { ...actor, permissions: [permission] };
}

/** A chave de acesso e o token por execucao: agem pela pessoa sem sessao, so nas rotas de `ACCESS_KEY_ROUTES`. */
const actsForPerson = (actor: AuthenticatedUser): boolean => actor.credential === "access-key" || actor.credential === "run-token";

/**
 * Aplica a politica declarada pela rota ao que o cracha diz. Uma sessao do gateway recusa a chave de
 * dispositivo: ela so vale nas rotas do servico local. A chave de acesso da pessoa
 * e o token por execucao so entram na rota que o chamador marcar (`accessKey`, a
 * lista `ACCESS_KEY_ROUTES`): todas as outras exigem sessao (ADR 0060 e 0061).
 */
export function authenticateRequest(
  authentication: ApiAuthentication,
  claims: AuthBadgeClaims,
  options: { sharedRead?: boolean; accessKey?: boolean; sessionOnly?: boolean } = {},
): AuthenticatedUser {
  const actor = identityOf(claims);
  const permission = DEVICE_PERMISSION_OF[authentication];
  if (permission) {
    const device = authenticateDevice(permission, actor);
    if (device.shared || actsForPerson(device)) throw new HttpError(403, "Forbidden");
    return device;
  }
  if (actor.permissions) throw new HttpError(403, "Forbidden");
  if (actor.shared && !options.sharedRead) throw new HttpError(403, "Forbidden");
  if (actsForPerson(actor) && !options.accessKey) throw new HttpError(403, "Forbidden");
  if (options.sessionOnly && actor.credential !== "session") throw new HttpError(403, "Forbidden");
  return actor;
}
