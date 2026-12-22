import type { ModelSelection } from "@repo/contracts";
import { claudeCodeEnabled, claudeCodeOwner } from "@repo/claude-code";
import { getServerEnv, type ServerEnv } from "../../config/env";

/** So o dono da maquina usa esta escolha? O Claude Code da assinatura (ADR 0037) roda com as permissoes dele. */
export function ownerOnly(selection: ModelSelection): boolean {
  return selection.provider === "claude_code";
}

/**
 * Quem pode mandar a mensagem com esta escolha (`undefined`: qualquer um, cada um com o proprio, ou, numa escolha so do dono,
 * ninguem: quem chama confere `ownerOnly` antes). O Claude Code da assinatura roda com as permissoes do dono desta maquina: so ele,
 * sempre, e o dono e o usuario que o auth devolve para a chave de acesso que a maquina guarda (nunca um id configurado). Nos
 * provedores do catalogo cada pessoa paga com a propria chave e as ferramentas agem em nome dela (spec #434, #479).
 */
export async function modelOwnerFor(selection: ModelSelection, env: ServerEnv = getServerEnv()): Promise<string | undefined> {
  return ownerOnly(selection) && claudeCodeEnabled(env) ? claudeCodeOwner(env) : undefined;
}
