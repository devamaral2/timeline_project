import type { AgentRole } from "@repo/contracts/agent-runs";
import type { McpServerSpec } from "./config";
import type { ToolListCache } from "./tool-list-cache";

/** O que o worker sabe dos servidores MCP: o `config/mcp.json` lido, o ambiente dos `${VAR}` e a lista de tools em memoria. */
export interface McpRuntime {
  specs: ReadonlyMap<string, McpServerSpec>;
  env: Readonly<Record<string, string | undefined>>;
  cache: ToolListCache;
  /**
   * Os servidores que uma execucao conecta, quando o ambiente os fixa (testes). Sem a funcao, valem os do papel aplicado
   * (`roles/catalog.ts`, ADR 0051): `braid` nunca entra, e da capability `app`, e as tools do dominio entrariam duas vezes.
   */
  serversFor?(role: AgentRole): readonly string[];
  connectTimeoutMs?: number;
  closeTimeoutMs?: number;
}

/** O servidor do app: as tools dele sao da capability `app` (fase 3), nao da `mcp`. */
export const APP_MCP_SERVER = "braid";

/** Os servidores de uma execucao: o `serversFor` do ambiente, se houver; senao os do papel (`fromRole`, do catalogo). */
export function serversOf(runtime: McpRuntime, role: AgentRole, fromRole: readonly string[]): McpServerSpec[] {
  const names = runtime.serversFor?.(role) ?? fromRole;
  return names.filter((name) => name !== APP_MCP_SERVER).flatMap((name) => {
    const spec = runtime.specs.get(name);
    return spec ? [spec] : [];
  });
}
