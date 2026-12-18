/**
 * A entrada `@repo/agents/runtime`: o que o servico do agente (`apps/agent-service`) importa do pacote, sem o `agents.db`
 * (nem o `@repo/sqlite`): o montador, o laco, o pi, as capabilities sem dominio, o modelo e as metricas de cache. O protocolo
 * do WebSocket e a outra entrada do servico, `@repo/agents/service-protocol`.
 */
export * from "./assemble-agent";
export * from "./builtin-model";
export * from "./cache-metrics";
export * from "./compaction";
export * from "./capabilities";
export * from "./capability";
export * from "./context-compactor";
export * from "./errors";
export * from "./model-catalog";
export * from "./pi";
export * from "./run-loop";
export * from "./stream-at-effort";
export * from "./transcript";
