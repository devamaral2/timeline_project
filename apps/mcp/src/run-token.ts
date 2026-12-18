import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Os papeis do agente geral (`ROLES` de `@repo/contracts/agent-runs`). O MCP e uma imagem sem dependencia de workspace (como o seu
 * `vocabulary.ts`), entao repete a lista, e `test/agent-service` confere que e a mesma.
 */
export const ROLES = ["organizador", "researcher", "coder"] as const;

/** O que o worker afirma ao emitir o token de uma execucao (ADR 0053). `exp` e em segundos desde a epoca. */
export interface RunTokenClaims {
  userId: string;
  runId: string;
  projectId?: string;
  role: (typeof ROLES)[number];
  exp: number;
}

const VERSION = "v1";

/**
 * Confere o token por execucao: `v1.<claims em base64url>.<HMAC-SHA256 em base64url>`, assinado pelo worker com o
 * `AGENT_RUN_TOKEN_SECRET`. O formato e o de `apps/worker/src/agents/agent-service/run-token.ts`; um teste de `test/agent-service`
 * assina de um lado e confere do outro. Devolve as afirmacoes, ou `undefined` para qualquer coisa que nao vale: assinatura que
 * nao fecha (inclusive afirmacoes trocadas depois de assinar), formato estranho, vencido ou sem usuario ou execucao.
 */
export function verifyRunToken(token: string, secret: string | undefined, now: number = Date.now()): RunTokenClaims | undefined {
  if (!secret) return undefined;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return undefined;
  const [, payload, mac] = parts as [string, string, string];

  const expected = createHmac("sha256", secret).update(`${VERSION}.${payload}`).digest();
  const presented = Buffer.from(mac, "base64url");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return undefined;

  let claims: Partial<RunTokenClaims>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<RunTokenClaims>;
  } catch {
    return undefined;
  }
  const { userId, runId, projectId, role, exp } = claims;
  if (typeof userId !== "string" || userId === "" || typeof runId !== "string" || runId === "") return undefined;
  if (projectId !== undefined && typeof projectId !== "string") return undefined;
  if (!ROLES.includes(role as (typeof ROLES)[number])) return undefined;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp * 1000 <= now) return undefined;
  return { userId, runId, ...(projectId ? { projectId } : {}), role: role as RunTokenClaims["role"], exp };
}
