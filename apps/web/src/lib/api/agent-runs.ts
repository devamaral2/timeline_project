import {
  ACCEPT_AWAITING_USER_QUERY,
  ACCEPT_AWAITING_USER_VALUE,
  type AgentRunDetailDto,
  type AgentRunDto,
  type TaskSituation,
  type AgentRunUpdatesPageDto,
  type CancelAgentRunResultDto,
  type CreateAgentRunInput,
  type DeployRunSnapshot,
  type DeployStepLogRead,
} from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const agentRunsRoutes = {
  listAgentRuns: "GET /api/agent-runs",
  createAgentRun: "POST /api/agent-runs",
  getAgentRun: "GET /api/agent-runs/{runId}",
  cancelAgentRun: "POST /api/agent-runs/{runId}/cancel",
  setAgentRunSituation: "PUT /api/agent-runs/{runId}/situation",
  listAgentRunUpdates: "GET /api/agent-runs/{runId}/updates",
  getAgentRunDeploy: "GET /api/agent-runs/{runId}/deploy",
  getAgentRunDeployStepLog: "GET /api/agent-runs/{runId}/deploy/steps/{stepId}/log",
} as const;

/**
 * Rotas que as telas por tipo de execucao ja chamam e que o backend ainda nao tem (planos #352/#354, slice S26).
 * `route-coverage.test.ts` confere que elas continuam fora do catalogo: quando a API as ganhar, o teste falha e elas
 * passam para `agentRunsRoutes`. Ate la, contra a API real essas telas mostram o aviso de que nao carregaram.
 */
export const pendingAgentRunRoutes: Record<string, string> = {};

/** O stream SSE da execucao. Quem o abre e o `EventSource` (use-agent-run), nao o `authedFetch`. */
export const agentRunStreamRoute = "GET /api/agent-runs/{runId}/stream";

/**
 * O aviso de que este cliente conhece Aguardando resposta (`awaiting_user`, ADR 0046). Sem ele, as rotas de execucao devolvem
 * Concluida com a fase `waiting`, que e o que os clientes publicados leem.
 */
const KNOWS_AWAITING_USER = { [ACCEPT_AWAITING_USER_QUERY]: ACCEPT_AWAITING_USER_VALUE };

/** As execucoes do usuario, da mais nova para a mais antiga; `projectId` estreita por projeto. */
export function listAgentRuns(filters: { projectId?: string; limit?: number } = {}): Promise<AgentRunDto[]> {
  return apiRequest<AgentRunDto[]>("GET", "/api/agent-runs", { query: { projectId: filters.projectId, limit: filters.limit, ...KNOWS_AWAITING_USER } });
}

/**
 * Abre a execucao: volta enfileirada (201). A mesma chave devolve a mesma execucao. Com `conversationId` ela e o proximo
 * turno dessa conversa (404 se a conversa nao existe ou nao e do usuario; nenhuma rota cria a conversa ainda).
 */
export function createAgentRun(input: CreateAgentRunInput, options: { idempotencyKey: string }): Promise<AgentRunDto> {
  return apiRequest<AgentRunDto>("POST", "/api/agent-runs", { body: input, idempotencyKey: options.idempotencyKey });
}

/** A execucao com o projeto dela e as tarefas e os artefatos que ela criou. */
export function getAgentRun(runId: string): Promise<AgentRunDetailDto> {
  return apiRequest<AgentRunDetailDto>("GET", `/api/agent-runs/${encodeURIComponent(runId)}`, { query: KNOWS_AWAITING_USER });
}

/**
 * Pede o cancelamento. `cancelled`: parou na hora. `requested`: roda em outro processo, que so ve o pedido na proxima
 * consulta de cancelamento do worker (2 s por padrao, `WORKER_AGENTS_CANCEL_POLL_MS`); `maxLatencyMs` e a espera de pior
 * caso. `finished`: ja tinha acabado.
 */
export function cancelAgentRun(runId: string): Promise<CancelAgentRunResultDto> {
  return apiRequest<CancelAgentRunResultDto>("POST", `/api/agent-runs/${encodeURIComponent(runId)}/cancel`);
}

/** A revisao da execucao que terminou; vale a ultima gravacao. Devolve a execucao, com a situacao em `meta.situation`. */
export function setAgentRunSituation(runId: string, situation: TaskSituation): Promise<AgentRunDto> {
  return apiRequest<AgentRunDto>("PUT", `/api/agent-runs/${encodeURIComponent(runId)}/situation`, { body: { situation }, query: KNOWS_AWAITING_USER });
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

/** O instantaneo do deploy que o pipeline relatou para esta execucao (`kind: "deploy"`). */
export function getAgentRunDeploy(runId: string): Promise<DeployRunSnapshot> {
  return apiRequest<DeployRunSnapshot>("GET", `/api/agent-runs/${encodeURIComponent(runId)}/deploy`);
}

/** O log de uma etapa do deploy a partir de um deslocamento em bytes (o mesmo contrato do log da tarefa). */
export function getAgentRunDeployStepLog(runId: string, stepId: string, offset: number): Promise<DeployStepLogRead> {
  return apiRequest<DeployStepLogRead>("GET", `/api/agent-runs/${encodeURIComponent(runId)}/deploy/steps/${encodeURIComponent(stepId)}/log`, { query: { offset } });
}
