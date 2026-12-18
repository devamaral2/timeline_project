import type { StartMessage } from "@repo/agents/service-protocol";
import type { McpServerSpec } from "./config";
import type { ToolListCache } from "./tool-list-cache";

/** O que o servico sabe dos servidores MCP: o `config/mcp.json` lido, o ambiente dos `${VAR}` e a lista de tools em memoria. */
export interface McpRuntime {
  specs: ReadonlyMap<string, McpServerSpec>;
  env: Readonly<Record<string, string | undefined>>;
  cache: ToolListCache;
  /**
   * Os servidores que uma execucao conecta, quando o ambiente os fixa (testes). Sem a funcao, valem os do papel do `start`
   * (`roles/catalog.ts`, ADR 0051) e, num `start` sem papel, todos os do arquivo menos o `braid`, que e da capability `app`: as
   * tools do dominio entrariam duas vezes.
   */
  serversFor?(start: StartMessage): readonly string[];
  connectTimeoutMs?: number;
  closeTimeoutMs?: number;
}

/** O servidor do app: as tools dele sao da capability `app` (fase 3), nao da `mcp`. */
export const APP_MCP_SERVER = "braid";

/**
 * Os servidores de uma execucao: o `serversFor` do ambiente, se houver; senao os do papel (`fromRole`, do catalogo, quando o
 * `start` traz papel); senao todos os do arquivo, menos o `braid`.
 */
export function serversOf(runtime: McpRuntime, start: StartMessage, fromRole?: readonly string[]): McpServerSpec[] {
  const names = runtime.serversFor?.(start) ?? fromRole ?? [...runtime.specs.keys()].filter((name) => name !== APP_MCP_SERVER);
  return names.flatMap((name) => {
    const spec = runtime.specs.get(name);
    return spec ? [spec] : [];
  });
}
