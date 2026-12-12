import type { ModelSelection } from "@repo/contracts";
import { claudeCodeOwner } from "@repo/claude-code";
import { getServerEnv } from "../../config/env";

/**
 * O dono que as ferramentas da agenda representam (ADR 0019). As ferramentas agem sempre como o dono do MCP, entao
 * so ficam ligadas com o token do MCP e com o dono conhecido; e so ele usa o modo modelo enquanto elas estao ligadas.
 */
function modelAgendaOwner(): string | undefined {
  const env = getServerEnv();
  return env.MCP_URL && env.MCP_TOKEN && env.MCP_OWNER_USER_ID ? env.MCP_OWNER_USER_ID : undefined;
}

/**
 * Quem pode mandar a mensagem com esta escolha (`undefined`: qualquer um, cada um com o proprio). O Claude Code da
 * assinatura (ADR 0037) roda com as permissoes do dono desta maquina: so ele, sempre. Os outros provedores, so o dono
 * do MCP enquanto as ferramentas da agenda estao ligadas.
 */
export function modelOwnerFor(selection: ModelSelection): string | undefined {
  return selection.provider === "claude_code" ? claudeCodeOwner() : modelAgendaOwner();
}
