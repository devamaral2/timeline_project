/**
 * A matriz HTTP da API: uma entrada por operação, com o status de sucesso, o
 * formato da resposta e a identidade que a rota exige.
 *
 * Ela não depende de metadata de decorators: é a mesma lista que a linha de
 * base executa contra o servidor Fastify. Se uma operação sair daqui ou mudar de
 * contrato, os dois lados acusam.
 */

export type ApiHttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** Quem a rota aceita: a sessão encaminhada pelo gateway ou a chave de dispositivo (transcrição ou relato de deploy). */
export type ApiAuthentication = "gateway-session" | "transcription-device-key" | "deploy-device-key";

/** `json-or-empty` é a reserva do serviço local: 200 com pedido ou 204 sem corpo quando a fila está vazia. */
export type ApiResponseFormat = "json" | "empty" | "json-or-empty" | "event-stream";

export interface ApiHttpOperation {
  method: ApiHttpMethod;
  /** O caminho como no documento OpenAPI, com `{param}` no lugar dos ids. */
  path: string;
  successStatuses: readonly (200 | 201 | 202 | 204)[];
  responseFormat: ApiResponseFormat;
  authentication: ApiAuthentication;
}

export const API_HTTP_OPERATIONS: readonly ApiHttpOperation[] = [
  { method: "GET", path: "/api/tasks", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/tasks/tracked", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/tasks", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/agent/changes", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/tasks/daily-reading", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/tasks/daily-reading/whatsapp-summary", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/tasks/sleep-night", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/tasks/workout", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/tasks/transcription-requests", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/transcription-worker/next", successStatuses: [200, 204], responseFormat: "json-or-empty", authentication: "transcription-device-key" },
  { method: "POST", path: "/api/transcription-worker/lease", successStatuses: [200], responseFormat: "json", authentication: "transcription-device-key" },
  { method: "POST", path: "/api/transcription-worker/deliver", successStatuses: [200], responseFormat: "json", authentication: "transcription-device-key" },
  { method: "PUT", path: "/api/deploy-report/runs/{runId}", successStatuses: [200], responseFormat: "json", authentication: "deploy-device-key" },
  { method: "PUT", path: "/api/deploy-report/runs/{runId}/steps/{stepId}/log", successStatuses: [200], responseFormat: "json", authentication: "deploy-device-key" },
  { method: "GET", path: "/api/agent-runs/{runId}/deploy", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/agent-runs/{runId}/deploy/steps/{stepId}/log", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/tasks/{taskId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PATCH", path: "/api/tasks/{taskId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/tasks/{taskId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },

  { method: "GET", path: "/api/tags", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/computer/screen", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/places", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/connections", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/connections/toolkits", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/connections/toolkits/{slug}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/connections/toolkits/{slug}/guide/refresh", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/connections", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/connections/{connectionId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/vault", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/vault/{name}", successStatuses: [202], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/vault/{name}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/repositories", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/repositories/{owner}/{repo}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/repositories/{owner}/{repo}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/permissions", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/permissions/{service}/{operation}/{owner}/{repo}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/providers", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/custom-providers", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/custom-providers/{id}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/custom-providers/{id}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/free-usage", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/default-model", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/default-model", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/router-model", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/router-model", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/router-model", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/machines", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/machines/{machineId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/machines/{machineId}/models/{modelId}/request", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/machines/{machineId}/orders", successStatuses: [200], responseFormat: "event-stream", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/machines/{machineId}/folders", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/machines/{machineId}/folders/open", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/machines/{machineId}/folders/{requestId}/answer", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/machines/{machineId}/generations/{generationId}/claim", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/machines/{machineId}/generations/{generationId}/output", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/machines/{machineId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/ollama-models", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/ollama-models/tags", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/agents", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/agents", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "PATCH", path: "/api/ai/agents/{agentId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/agents/{agentId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/skills/available", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/skills", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/skills/created", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/ai/skills/{skillId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/ai/skills/{skillId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/skills/{skillId}/files", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/roles/{role}/files", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },

  { method: "GET", path: "/api/artifacts", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/artifacts", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/artifacts/{artifactId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PATCH", path: "/api/artifacts/{artifactId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/artifacts/{artifactId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "PUT", path: "/api/artifacts/{artifactId}/bookmark", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },

  { method: "GET", path: "/api/projects", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/projects", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/projects/mark-catalog", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/projects/{projectId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PATCH", path: "/api/projects/{projectId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },

  { method: "GET", path: "/api/recurrences", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/recurrences", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/recurrences/{recurrenceId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PATCH", path: "/api/recurrences/{recurrenceId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/recurrences/{recurrenceId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },

  { method: "POST", path: "/api/requests", successStatuses: [202], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/requests/edit", successStatuses: [202], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/requests/model/options", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/requests/model/claude-code/commands", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/requests/commands", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/requests/model", successStatuses: [202], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/requests/voice", successStatuses: [202], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/requests/scheduled", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/requests/scheduled", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/requests/scheduled/{taskId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/requests/scheduled/{taskId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "DELETE", path: "/api/requests/scheduled/{taskId}", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "POST", path: "/api/requests/scheduled/{taskId}/runs", successStatuses: [202], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/requests/scheduled/{taskId}/activation", successStatuses: [204], responseFormat: "empty", authentication: "gateway-session" },
  { method: "PUT", path: "/api/requests/local/{sessionId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/requests", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/requests/{requestId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/requests/{requestId}/cancel", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/requests/{requestId}/skip-review", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/requests/{requestId}/project", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },

  { method: "GET", path: "/api/ai/config", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/config/file", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/ai/config/backups", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/config/restore", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/ai/config/edit-request", successStatuses: [202], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/agent-runs", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/agent-runs", successStatuses: [201], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/agent-runs/{runId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/agent-runs/{runId}/cancel", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/agent-runs/{runId}/situation", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/agent-runs/{runId}/updates", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/threads", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/threads/{threadId}", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "PUT", path: "/api/threads/{threadId}/situation", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "GET", path: "/api/external-writes", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/external-writes/{requestId}/approval", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/external-writes/{requestId}/rejection", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  { method: "POST", path: "/api/external-writes/{requestId}/permission", successStatuses: [200], responseFormat: "json", authentication: "gateway-session" },
  // O stream (SSE) responde 204, sem corpo, a quem pede o de uma execucao que ja acabou e nao tem nada depois do cursor.
  { method: "GET", path: "/api/agent-runs/{runId}/stream", successStatuses: [200], responseFormat: "event-stream", authentication: "gateway-session" },
] as const;

/** As duas rotas de documentação; nenhuma delas passa por autenticação. */
export const API_PUBLIC_PATHS: readonly { method: "GET"; path: string }[] = [
  { method: "GET", path: "/openapi.json" },
  { method: "GET", path: "/docs" },
] as const;

export function operationKey(operation: Pick<ApiHttpOperation, "method" | "path">): string {
  return `${operation.method} ${operation.path}`;
}

/** O caminho concreto para um id de teste, mantendo a forma da matriz. */
export function concretePath(path: string, params: Record<string, string> = {}): string {
  return path.replace(/\{(\w+)\}/g, (_match, name: string) => params[name] ?? `missing-${name}`);
}
