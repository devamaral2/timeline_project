import { lookup } from "node:dns/promises";
import {
  type AgentCapability,
  type Api,
  createNodeHttpPort,
  createSubAgentCapability,
  createWebAccessCapability,
  type Model,
  type StreamFn,
} from "@repo/agents/runtime";
import { MCP_CAPABILITY } from "../mcp/capability";
import { ASK_USER_CAPABILITY, createAskUserCapability } from "./ask-user";

/** Os enderecos de um nome, todos: o guard de SSRF do `web-access` confere cada um antes de a conexao sair. */
const resolveAddresses = async (hostname: string): Promise<string[]> =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

export interface CatalogContext {
  model: Model<Api>;
  streamFn: StreamFn;
  /** O `ask_user` avisa o worker. */
  onAsk(question: string, toolCallId: string): void;
}

/**
 * As capabilities do servico que nao dependem do dominio (a fase 2 do TDD): `web-access`, `sub-agent` (so com `web-access`) e
 * `ask-user`. As de dominio chegam pelo MCP do app (`app.ts`, ADR 0053). Devolve todas; a execucao ativa as que o worker pediu.
 */
export function createCapabilityCatalog(context: CatalogContext): AgentCapability[] {
  const web = createWebAccessCapability({ http: createNodeHttpPort(), lookup: resolveAddresses });
  // O sub-agente delega pesquisa na web; nao escreve em lugar nenhum.
  const subAgent = createSubAgentCapability({ model: context.model, streamFn: context.streamFn, capabilities: [web], allow: [web.name] });
  return [web, subAgent, createAskUserCapability({ onAsk: context.onAsk })];
}

/** `mcp` nao esta em `createCapabilityCatalog`: ela conecta nos servidores (assincrono) e a monta a execucao (`mcp/runtime.ts`). */
export const SERVICE_CAPABILITIES = ["web-access", "sub-agent", ASK_USER_CAPABILITY, MCP_CAPABILITY] as const;
