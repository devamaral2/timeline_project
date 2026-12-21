import type { ModelSelection } from "@repo/contracts";
import { claudeCodeOwner } from "@repo/claude-code";

/**
 * Quem pode mandar a mensagem com esta escolha (`undefined`: qualquer um, cada um com o proprio). O Claude Code da
 * assinatura (ADR 0037) roda com as permissoes do dono desta maquina: so ele, sempre. Nos provedores do catalogo cada
 * pessoa paga com a propria chave e as ferramentas agem em nome dela (spec #434, #479).
 */
export function modelOwnerFor(selection: ModelSelection): string | undefined {
  return selection.provider === "claude_code" ? claudeCodeOwner() : undefined;
}
