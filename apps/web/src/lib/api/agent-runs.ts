import type { AgentRunDetailDto, AgentRunDto, AgentRunUpdatesPageDto, CancelAgentRunResultDto, CreateAgentRunInput } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const agentRunsRoutes = {
  listAgentRuns: "GET /api/agent-runs",
  createAgentRun: "POST /api/agent-runs",
  getAgentRun: "GET /api/agent-runs/{runId}",
  cancelAgentRun: "POST /api/agent-runs/{runId}/cancel",
  listAgentRunUpdates: "GET /api/agent-runs/{runId}/updates",
} as const;

/** O stream SSE da execucao. Quem o abre e o `EventSource` (use-agent-run), nao o `authedFetch`. */
export const agentRunStreamRoute = "GET /api/agent-runs/{runId}/stream";

/** As execucoes do usuario, da mais nova para a mais antiga; `projectId` estreita por projeto. */
export function listAgentRuns(filters: { projectId?: string; limit?: number } = {}): Promise<AgentRunDto[]> {
  return apiRequest<AgentRunDto[]>("GET", "/api/agent-runs", { query: { projectId: filters.projectId, limit: filters.limit } });
}

/** Abre a execucao: volta enfileirada (201). A mesma chave devolve a mesma execucao. */
export function createAgentRun(input: CreateAgentRunInput, options: { idempotencyKey: string }): Promise<AgentRunDto> {
  return apiRequest<AgentRunDto>("POST", "/api/agent-runs", { body: input, idempotencyKey: options.idempotencyKey });
}

/** A execucao com o projeto dela e as tarefas e os artefatos que ela criou. */
export function getAgentRun(runId: string): Promise<AgentRunDetailDto> {
  return apiRequest<AgentRunDetailDto>("GET", `/api/agent-runs/${encodeURIComponent(runId)}`);
}

/**
 * Pede o cancelamento. `cancelled`: parou na hora. `requested`: roda em outro processo, que so ve o pedido no proximo
 * batimento; `maxLatencyMs` e a espera de pior caso. `finished`: ja tinha acabado.
 */
export function cancelAgentRun(runId: string): Promise<CancelAgentRunResultDto> {
  return apiRequest<CancelAgentRunResultDto>("POST", `/api/agent-runs/${encodeURIComponent(runId)}/cancel`);
}

/** Uma pagina do log depois do cursor (o mesmo `seq` do stream). */
export function listAgentRunUpdates(runId: string, after: number, limit?: number): Promise<AgentRunUpdatesPageDto> {
  return apiRequest<AgentRunUpdatesPageDto>("GET", `/api/agent-runs/${encodeURIComponent(runId)}/updates`, { query: { after, limit } });
}

/**
 * O endereco do stream, no mesmo dominio do app (o `proxy.ts` troca o cookie pelo `Authorization`). `after` e o cursor da
 * primeira conexao; ao reconectar sozinho o `EventSource` manda o `Last-Event-ID` e ele vale mais.
 */
export function agentRunStreamUrl(runId: string, after: number): string {
  return `/api/agent-runs/${encodeURIComponent(runId)}/stream${after > 0 ? `?after=${after}` : ""}`;
}
