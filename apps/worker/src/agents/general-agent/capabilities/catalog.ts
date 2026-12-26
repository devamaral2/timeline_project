import { lookup } from "node:dns/promises";
import {
  type AgentCapability,
  createNodeHttpPort,
  createWebAccessCapability,
  type ResolvedModel,
} from "@repo/agents";
import { ASK_USER_CAPABILITY } from "../../chat-turn/ask-user/ask-user";
import type { Helper } from "../../model-choice/helper";
import { CODEMODE_CAPABILITY } from "../codemode/capability";
import { MCP_CAPABILITY } from "../mcp/capability";

/** A capability do box (arquivos e shell, `capabilities/workspace.ts`): sem box para o usuario da execucao (ADR 0057) ou com o box fora do ar, o `coder` roda como `researcher` (`applyRole`). */
export const WORKSPACE_CAPABILITY = "workspace";

/** O nome da capability `web-access` do `packages/agents`. */
export const WEB_ACCESS_CAPABILITY = "web-access";

/** Os enderecos de um nome, todos: o guard de SSRF do `web-access` confere cada um antes de a conexao sair. */
const resolveAddresses = async (hostname: string): Promise<string[]> =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

export type CatalogContext = Pick<ResolvedModel, "model" | "streamFn">;

/**
 * As capabilities do papel que nao dependem do dominio e que nao precisam de montagem assincrona: `web-access` e `sub-agent` (so
 * com `web-access`). O `ask-user` e o do turno (`chat-turn/ask-user`, que guarda a pergunta em `run.meta`); as de dominio chegam
 * pelo MCP do app (`app.ts`, ADR 0053). Devolve todas; a execucao ativa as que o papel pede.
 */
export function createCapabilityCatalog(
  context: CatalogContext,
  guard: (capability: AgentCapability) => AgentCapability | undefined,
  helper: Pick<Helper, "capability">,
): AgentCapability[] {
  // A web passa pela conferencia de conteudo antes de ir ao sub-agente: o que ele le tambem e conferido.
  const web = guard(createWebAccessCapability({ http: createNodeHttpPort(), lookup: resolveAddresses }));
  // O sub-agente delega pesquisa na web; nao escreve em lugar nenhum. Sem a web (a pessoa a desligou no agente) nao ha o que delegar.
  return web ? [web, helper.capability(context, [web])] : [];
}

/**
 * `mcp` e `codemode` nao estao em `createCapabilityCatalog`: a `mcp` conecta nos servidores (assincrono, `mcp/runtime.ts`) e o
 * `codemode` se monta depois das outras, porque as tools que o script chama sao as delas. Quem monta ambas e a execucao do papel.
 */
export const ROLE_CAPABILITIES = ["web-access", "sub-agent", ASK_USER_CAPABILITY, MCP_CAPABILITY, CODEMODE_CAPABILITY] as const;
