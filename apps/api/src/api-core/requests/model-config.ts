import type { ModelSelection } from "@repo/contracts";
import { getServerEnv } from "../../config/env";
import { claudeCodeOwner } from "../../infrastructure/claude-code/claude-code-env";
import { modelOptions } from "./model-catalog";

/**
 * O dono que as ferramentas da agenda representam (ADR 0019). As ferramentas agem sempre como o dono do MCP, entao
 * so ficam ligadas com o token do MCP e com o dono conhecido; e so ele usa o modo modelo enquanto elas estao ligadas.
 */
export function modelAgendaOwner(): string | undefined {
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

/**
 * O modelo que responde um pedido de configuracao que o JEV de entrada manda ao modo modelo: a escolha padrao deste
 * ambiente. Nada sem nenhuma chave de provedor, ou quando as ferramentas da agenda estao ligadas e o usuario nao e o
 * dono delas (a mesma regra de `POST /api/requests/model`). Nunca o Claude Code da assinatura (o padrao quando ele e o
 * unico provedor): ele so atende quem o escolheu, e uma conversa do assistente segue no assistente.
 */
export async function configModelFor(userId: string): Promise<ModelSelection | undefined> {
  const selection = (await modelOptions())?.default;
  if (!selection || selection.provider === "claude_code") return undefined;
  const owner = modelAgendaOwner();
  return owner !== undefined && userId !== owner ? undefined : selection;
}
