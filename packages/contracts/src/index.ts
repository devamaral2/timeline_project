/**
 * Shapes que a API HTTP fala. E o unico subpath que os clientes consomem,
 * com `import type`: o JS emitido aqui e vazio de proposito, para que nenhum
 * cliente carregue classe de dominio. A excecao sao os grupos de status
 * (`task-status-groups`, `request-status-groups`) e o teto de tentativas da execucao agendada
 * (`schedule`) e os limites e recursos dos agentes da pessoa (`person-agents`, `agent-features`, `agent-skills`) e os comandos do chat (`chat-commands`): valores sem dependencia, que todo cliente
 * pergunta em vez de repetir.
 */
export type { DataOrigin } from "./data-origin";
export type * from "./tasks/task-types";
export * from "./tasks/task-status-groups";
export * from "./agent/request-status-groups";
export * from "./agent/chat-text";
export type * from "./tasks/task.dto";
export type * from "./tasks/task.input";
export * from "./tasks/schedule";
export type * from "./tasks/project-mark-catalog";
export type * from "./tasks/daily-reading";
export type * from "./tasks/transcription-request";
export type * from "./tasks/transcription-worker";
export type * from "./tasks/deploy-report";
export type * from "./tasks/local-chat-report";
export type * from "./tasks/tag-suggestion.dto";
export type * from "./tasks/place-suggestion.dto";
export type * from "./tasks/notification-offset-minutes";
export type * from "./artifacts/artifact.dto";
export type * from "./artifacts/artifact.input";
export type * from "./artifacts/artifact-view";
export type * from "./artifacts/custom-artifact";
export type * from "./artifacts/types/agent-file-data";
export type * from "./artifacts/types/food-data";
export type * from "./artifacts/types/sleep-data";
export type * from "./artifacts/types/workout-session-data";
export type * from "./artifacts/types/saved-content-data";
export type * from "./artifacts/types/text-data";
export type * from "./artifacts/types/training-data";
export type * from "./artifacts/types/workout-data";
export type * from "./recurrences/recurrence-rule";
export type * from "./recurrences/recurrence.dto";
export type * from "./agent/agent-trace.dto";
export type * from "./agent/request.dto";
export * from "./agent/sensitive-data";
export * from "./agent/model.dto";
export * from "./agent/open-run-limit";
export * from "./agent/prompt-injection";
export * from "./agent/run-error-text";
export type * from "./providers";
export * from "./agent-features";
export * from "./agent-skills";
export * from "./person-agents";
export * from "./chat-commands";
export * from "./machines";
export * from "./machine-orders";
export * from "./machine-folders";
export * from "./machine-generations";
export * from "./ollama-models";
export * from "./external-writes";
export type * from "./agent/composio-connection.dto";
export type * from "./agent-runs/agent-run.dto";
export * from "./agent-runs/agent-run-status";
export * from "./agent-runs/thread-situation";
export type * from "./agent-runs/thread.dto";
export type * from "./agent-runs/updates";
export type * from "./agent-runs/kinds";
