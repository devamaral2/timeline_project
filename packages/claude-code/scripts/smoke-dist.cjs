#!/usr/bin/env node
/**
 * Teste de fumaca do pacote construido: o vitest resolve do fonte e esconde o que so quebra no `node` de verdade (o
 * repositorio e CommonJS e o Agent SDK so existe como modulo ES). Carrega `@repo/claude-code` pelo mapa `exports`, confere
 * o que o pacote exporta e abre o Agent SDK por `loadClaudeAgentSdk` (o `await import` que o CommonJS exige).
 */
const assert = require("node:assert/strict");

const claudeCode = require("@repo/claude-code");

for (const name of ["ClaudeCodeAgent", "ClaudeCodeProbe", "claudeCodeProbe", "offeredCommands", "claudeCodeEnabled", "claudeCodeEnvFrom", "loadClaudeAgentSdk"]) {
  assert.ok(claudeCode[name], `${name} is exported`);
}
assert.equal(claudeCode.claudeCodeEnvFrom({ BRAID_CLAUDE_CODE: " ON " }).BRAID_CLAUDE_CODE, "on");

(async () => {
  const sdk = await claudeCode.loadClaudeAgentSdk();
  assert.equal(typeof sdk.query, "function", "the Agent SDK query function loads through import()");
  console.log("claude-code dist smoke ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
