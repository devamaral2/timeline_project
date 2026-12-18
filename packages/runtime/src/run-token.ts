import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * O token por execucao do agente geral (ADR 0050, ADR 0053): o worker o assina e o `apps/mcp` e o `apps/agent-box` o conferem, com o
 * mesmo `AGENT_RUN_TOKEN_SECRET`. Mora aqui, num modulo so de Node sem dependencia, para os tres usarem o mesmo par assinar/conferir
 * sem que o box importe o MCP nem o worker (`test/arquitetura`). Importe por `@repo/runtime/run-token`: o resto do pacote (logger,
 * `.env`) nao precisa ir junto.
 */

/**
 * Os papeis do agente geral (`ROLES` de `@repo/contracts/agent-runs`). Este modulo nao depende dos contratos (o MCP e o box nao
 * os carregam), entao repete a lista, e `test/general-agent` confere que e a mesma.
 */
export const ROLES = ["organizador", "researcher", "coder"] as const;
export type RunTokenRole = (typeof ROLES)[number];

/** O que o worker afirma ao emitir o token de uma execucao. `exp` e em segundos desde a epoca. */
export interface RunTokenClaims {
  userId: string;
  runId: string;
  projectId?: string;
  role: RunTokenRole;
  exp: number;
}

const VERSION = "v1";

/**
 * A validade padrao do token: 6 h. O worker nao tem um limite de duracao para o job (o batimento renova o lease enquanto a execucao
 * vive), entao o que cobre uma execucao longa (um coder, uma espera por rede) e este valor, que `AGENT_RUN_TOKEN_TTL_MS` troca. Cada
 * `start` (inclusive a retomada) leva um token novo, com a validade contada de novo.
 */
export const RUN_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

export interface RunTokenInput {
  /** O `AGENT_RUN_TOKEN_SECRET`, o mesmo de quem confere. */
  secret: string;
  userId: string;
  runId: string;
  projectId?: string | null;
  role: RunTokenRole;
  ttlMs?: number;
  /** O relogio, em milissegundos; os testes o fixam. */
  now?: number;
}

/**
 * Assina o token: `v1.<afirmacoes em base64url>.<HMAC-SHA256 em base64url>`. Quem o confere age como o `userId`, com o `projectId`
 * como projeto padrao do que cria (MCP do app) ou como o workspace onde trabalha (box).
 */
export function signRunToken(input: RunTokenInput): string {
  const exp = Math.floor(((input.now ?? Date.now()) + (input.ttlMs ?? RUN_TOKEN_TTL_MS)) / 1000);
  const claims = {
    userId: input.userId,
    runId: input.runId,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    role: input.role,
    exp,
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const mac = createHmac("sha256", input.secret).update(`${VERSION}.${payload}`).digest("base64url");
  return `${VERSION}.${payload}.${mac}`;
}

/**
 * Confere o token por execucao. Devolve as afirmacoes, ou `undefined` para qualquer coisa que nao vale: assinatura que nao fecha
 * (inclusive afirmacoes trocadas depois de assinar), formato estranho, vencido ou sem usuario ou execucao.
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
  if (!ROLES.includes(role as RunTokenRole)) return undefined;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp * 1000 <= now) return undefined;
  return { userId, runId, ...(projectId ? { projectId } : {}), role: role as RunTokenRole, exp };
}
