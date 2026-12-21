import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A credencial da tela do computador (ADR 0065), separada da das ferramentas: ela so abre a tela, nao chama ferramenta, e o token de
 * uma execucao nao abre a tela. Ate o token assinado pelo auth (spec #431, ticket #445), usa o mecanismo do box: um segredo por
 * pessoa, derivado. A diferenca e de onde ele sai: a API nao recebe o segredo mestre dos boxes (com ele assinaria token de
 * ferramentas), so a **raiz da tela**, derivada dele, que o carregador do 1Password calcula (`scripts/onepassword/loader.mjs`).
 *
 * - `deriveScreenRootSecret(mestre)`: a raiz. So abre telas.
 * - `deriveUserScreenSecret(raiz, userId)`: o segredo da tela de uma pessoa. O box guarda so o dele (`AGENT_BOX_SCREEN_SECRET`).
 *
 * Importe por `@repo/runtime/screen-token`: sem dependencia, como o `run-token`.
 */

const ROOT_LABEL = "braid-screen-root:v1";
const USER_LABEL = "braid-user-screen:v1:";
const VERSION = "screen1";
const MIN_SECRET_LENGTH = 32;
/** Vale so para abrir a conexao; a conexao aberta continua. */
export const SCREEN_TOKEN_TTL_MS = 60_000;

function assertSecret(secret: string, name: string): void {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) throw new Error(`${name} precisa ter pelo menos ${MIN_SECRET_LENGTH} caracteres.`);
}

export function deriveScreenRootSecret(masterSecret: string): string {
  assertSecret(masterSecret, "AGENT_BOX_MASTER_SECRET");
  return createHmac("sha256", masterSecret).update(ROOT_LABEL).digest("hex");
}

export function deriveUserScreenSecret(screenRootSecret: string, userId: string): string {
  assertSecret(screenRootSecret, "A raiz da tela");
  if (typeof userId !== "string" || userId.trim() === "") throw new Error("A tela precisa do id do usuario.");
  return createHmac("sha256", screenRootSecret).update(`${USER_LABEL}${userId}`).digest("hex");
}

export interface ScreenTokenClaims {
  userId: string;
  /** Segundos desde a epoca. */
  exp: number;
}

export function signScreenToken(input: { secret: string; userId: string; ttlMs?: number; now?: number }): string {
  const exp = Math.floor(((input.now ?? Date.now()) + (input.ttlMs ?? SCREEN_TOKEN_TTL_MS)) / 1000);
  const payload = Buffer.from(JSON.stringify({ userId: input.userId, exp })).toString("base64url");
  const mac = createHmac("sha256", input.secret).update(`${VERSION}.${payload}`).digest("base64url");
  return `${VERSION}.${payload}.${mac}`;
}

/** As afirmacoes, ou `undefined` para qualquer coisa que nao vale. */
export function verifyScreenToken(token: string, secret: string | undefined, now: number = Date.now()): ScreenTokenClaims | undefined {
  if (!secret) return undefined;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return undefined;
  const [, payload, mac] = parts as [string, string, string];
  const expected = createHmac("sha256", secret).update(`${VERSION}.${payload}`).digest();
  const presented = Buffer.from(mac, "base64url");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return undefined;
  let claims: Partial<ScreenTokenClaims>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<ScreenTokenClaims>;
  } catch {
    return undefined;
  }
  const { userId, exp } = claims;
  if (typeof userId !== "string" || userId === "" || typeof exp !== "number" || !Number.isFinite(exp) || exp * 1000 <= now) return undefined;
  return { userId, exp };
}
