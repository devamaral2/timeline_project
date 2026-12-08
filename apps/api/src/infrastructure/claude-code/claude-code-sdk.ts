// Os tipos vem do modulo ES por `import()` com `resolution-mode`: a API e CommonJS, e o Biome nao aceita atributos num
// `import type`.
export type ClaudeAgentSdk = typeof import("@anthropic-ai/claude-agent-sdk", { with: { "resolution-mode": "import" } });
export type ClaudeQuery = import("@anthropic-ai/claude-agent-sdk", { with: { "resolution-mode": "import" } }).Query;
export type ClaudeQueryOptions = import("@anthropic-ai/claude-agent-sdk", { with: { "resolution-mode": "import" } }).Options;
export type ClaudeMessage = import("@anthropic-ai/claude-agent-sdk", { with: { "resolution-mode": "import" } }).SDKMessage;

let loading: Promise<ClaudeAgentSdk> | undefined;

/** O Agent SDK so existe como modulo ES; a API e CommonJS, entao ele entra por `import()`, uma vez. */
export function loadClaudeAgentSdk(): Promise<ClaudeAgentSdk> {
  loading ??= import("@anthropic-ai/claude-agent-sdk").catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
