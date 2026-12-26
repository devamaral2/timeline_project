import { createClaudeCodeProviderTurn } from "../claude-code/claude-code-turn";
import type { ProviderTurn } from "../destination";

/**
 * O turno do provedor `claude_code` (ADR 0037). Dono: S13; o corpo mora em `../claude-code/` (so este arquivo e o do slot).
 * Le o ambiente de cada turno (`BRAID_OWNER_ACCESS_KEY`, `BRAID_CLAUDE_*`, `AUTH_INTERNAL_URL`, `AUTH_SERVICE_URL`), nao o da subida.
 */
export const claudeCodeProviderTurn: ProviderTurn = createClaudeCodeProviderTurn();
