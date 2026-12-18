import { createHmac } from "node:crypto";
import type { AgentRole } from "@repo/contracts/agent-runs";

/** Os papeis do agente geral (`ROLES` dos contratos); o token os leva para o MCP saber com que papel a execucao age. */
export type RunTokenRole = AgentRole;

/**
 * A validade padrao do token: 6 h. O worker nao tem um limite de duracao para o job (o batimento renova o lease enquanto a execucao
 * vive), entao o que cobre uma execucao longa (um coder, uma espera por rede) e este valor, que `AGENT_RUN_TOKEN_TTL_MS` troca. Cada
 * `start` (inclusive a retomada) leva um token novo, com a validade contada de novo.
 */
export const RUN_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

export interface RunTokenInput {
  /** O `AGENT_RUN_TOKEN_SECRET`, o mesmo do `apps/mcp`. */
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
 * O token por execucao do MCP do app (ADR 0053): `v1.<afirmacoes em base64url>.<HMAC-SHA256 em base64url>`, com o segredo
 * `AGENT_RUN_TOKEN_SECRET` que so o worker e o `apps/mcp` tem. O MCP age como o `userId` do token, com o `projectId` como projeto
 * padrao do que cria. O formato e o que `apps/mcp/src/run-token.ts` confere; um teste de `test/agent-service` assina daqui e
 * confere de la.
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
  const mac = createHmac("sha256", input.secret).update(`v1.${payload}`).digest("base64url");
  return `v1.${payload}.${mac}`;
}
