/**
 * O Claude Code da assinatura (ADR 0037) como pacote: o `ClaudeCodeAgent` que roda um turno pelo Agent SDK no `claude`
 * desta maquina, a sonda do `initialize` (conta, modelos, comandos `/`) e o ambiente do processo filho. Os dois
 * processos do backend o usam: a API, para o seletor de modelos e a rota dos comandos, e o worker, para o turno. Nao
 * conhece dominio, agentes, banco nem o pi; o Agent SDK e so ES, entao entra por `import()` (`loadClaudeAgentSdk`).
 */
export * from "./claude-code-agent";
export * from "./claude-code-commands";
export * from "./claude-code-env";
export * from "./claude-code-labels";
export * from "./claude-code-probe";
export * from "./claude-code-sdk";
export { type ClaudeCodeUsage, emptyUsage } from "./claude-code-trace";
