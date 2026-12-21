import { timingSafeEqual } from "node:crypto";
import { ADMIN_HEADER, CREDENTIAL_HEADER, CREDENTIALS, type Credential } from "@repo/contracts/access-key";
import { DEPLOY_REPORT_PERMISSION, DEVICE_PERMISSIONS_HEADER, TRANSCRIPTION_WORK_PERMISSION } from "@repo/contracts/device-key";
import { ACCESS_MODE_HEADER, SHARED_ACCESS_MODE } from "@repo/contracts/share-link";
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

/**
 * Confere que a requisicao veio do gateway Auth interno e devolve a identidade
 * encaminhada. Independente do transporte: o registrador declarativo do Fastify
 * chama esta regra e recebe o mesmo erro.
 */
export function authenticateGateway(
  headers: Readonly<Record<string, HeaderValue>>,
  internalServiceKey: string | undefined,
): AuthenticatedUser {
  const read = headerReader(headers);
  const presentedKey = read("x-auth-gateway-key");
  if (!internalServiceKey || !presentedKey) throw new HttpError(401, "Unauthorized");

  const expected = Buffer.from(internalServiceKey);
  const received = Buffer.from(presentedKey);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    throw new HttpError(403, "Forbidden");
  }

  const userId = read("x-auth-user-id");
  if (!userId) throw new HttpError(401, "Unauthorized");
  const sessionId = read("x-auth-session-id") || undefined;
  const credential = read(CREDENTIAL_HEADER);
  // Um tipo que a API nao conhece nunca vira sessao comum.
  if (credential !== undefined && !(CREDENTIALS as readonly string[]).includes(credential)) throw new HttpError(403, "Forbidden");
  const identity: AuthenticatedUser = { userId, sessionId, ...(credential ? { credential: credential as Credential } : {}) };
  const admin = read(ADMIN_HEADER);
  if (admin !== undefined && admin !== "true") throw new HttpError(403, "Forbidden");
  const accessMode = read(ACCESS_MODE_HEADER);
  // O papel (#488) so vale numa sessao: chave, link e chamador sem credencial nunca sao administradores.
  if (accessMode === undefined) return admin && credential === "session" ? { ...identity, admin: true } : identity;
  // Um modo que a API nao conhece nunca vira sessao comum.
  if (accessMode !== SHARED_ACCESS_MODE) throw new HttpError(403, "Forbidden");
  return { ...identity, shared: true };
}

/** A identidade do gateway com a permissao exclusiva de um servico local: a chave de outro servico e 403. */
function authenticateDevice(
  permission: typeof TRANSCRIPTION_WORK_PERMISSION | typeof DEPLOY_REPORT_PERMISSION,
  headers: Readonly<Record<string, HeaderValue>>,
  internalServiceKey: string | undefined,
): AuthenticatedUser {
  const actor = authenticateGateway(headers, internalServiceKey);
  const permissions = (headerReader(headers)(DEVICE_PERMISSIONS_HEADER) ?? "").split(",").map((value) => value.trim());
  if (!permissions.includes(permission)) throw new HttpError(403, "Forbidden");
  return { ...actor, permissions: [permission] };
}

/** O servico local de transcricao: a identidade do gateway com a permissao exclusiva dele. */
export function authenticateTranscriptionDevice(
  headers: Readonly<Record<string, HeaderValue>>,
  internalServiceKey: string | undefined,
): AuthenticatedUser {
  return authenticateDevice(TRANSCRIPTION_WORK_PERMISSION, headers, internalServiceKey);
}

/** O pipeline local de deploy: a identidade do gateway com a permissao exclusiva do relato (ADR 0031). */
export function authenticateDeployDevice(
  headers: Readonly<Record<string, HeaderValue>>,
  internalServiceKey: string | undefined,
): AuthenticatedUser {
  return authenticateDevice(DEPLOY_REPORT_PERMISSION, headers, internalServiceKey);
}

/** A chave de acesso e o token por execucao: agem pela pessoa sem sessao, so nas rotas de `ACCESS_KEY_ROUTES`. */
const actsForPerson = (actor: AuthenticatedUser): boolean => actor.credential === "access-key" || actor.credential === "run-token";

/**
 * Aplica a politica declarada pela rota. Uma sessao do gateway recusa a chave de
 * dispositivo: ela so vale nas rotas do servico local. A chave de acesso da pessoa
 * e o token por execucao so entram na rota que o chamador marcar (`accessKey`, a
 * lista `ACCESS_KEY_ROUTES`): todas as outras exigem sessao (ADR 0060 e 0061).
 */
export function authenticateRequest(
  authentication: ApiAuthentication,
  headers: Readonly<Record<string, HeaderValue>>,
  internalServiceKey: string | undefined,
  options: { sharedRead?: boolean; accessKey?: boolean; sessionOnly?: boolean } = {},
): AuthenticatedUser {
  if (authentication === "transcription-device-key" || authentication === "deploy-device-key") {
    const device = authentication === "deploy-device-key"
      ? authenticateDeployDevice(headers, internalServiceKey)
      : authenticateTranscriptionDevice(headers, internalServiceKey);
    if (device.shared || actsForPerson(device)) throw new HttpError(403, "Forbidden");
    return device;
  }
  const actor = authenticateGateway(headers, internalServiceKey);
  if (headerReader(headers)(DEVICE_PERMISSIONS_HEADER)) throw new HttpError(403, "Forbidden");
  if (actor.shared && !options.sharedRead) throw new HttpError(403, "Forbidden");
  if (actsForPerson(actor) && !options.accessKey) throw new HttpError(403, "Forbidden");
  if (options.sessionOnly && actor.credential !== "session") throw new HttpError(403, "Forbidden");
  return actor;
}
