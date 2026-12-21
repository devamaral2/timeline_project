import { resolve } from "node:path";
import type { CompactionSettings } from "@repo/agents";
import { createRunTokenIssuer, type RunTokenIssuer } from "../run-token/run-token-issuer";
import { type ComputerClient, createComputerClient } from "../computer/computer-client";
import type { ComputerTiming } from "../computer/acquire-computer";
import { createUserBoxDirectory, type UserBoxDirectory } from "./capabilities/box-directory";
import type { BoxTuning } from "./capabilities/workspace";
import { loadRoleCatalog, type RoleCatalog } from "./roles/catalog";
import { assertRoleSkills } from "./skills/role-skills";
import { loadSkillCatalog, type SkillCatalog } from "./skills/skills";
import { readMcpConfigFile } from "./mcp/config";
import { loadPiMcp } from "./mcp/pi-mcp";
import type { McpRuntime } from "./mcp/runtime";
import { ToolListCache } from "./mcp/tool-list-cache";

/** `config/mcp.json` fica ao lado de `src` e de `dist` do worker: o mesmo caminho serve ao `tsx` e ao worker compilado. */
export const MCP_CONFIG_FILE = resolve(__dirname, "../../../config/mcp.json");

/**
 * O que o agente geral com papeis precisa do ambiente do worker, lido uma vez na partida (ADR 0050, ADR 0051): o catalogo de
 * papeis e o de skills, os servidores MCP externos, o endereco do MCP do app e o segredo dos tokens por execucao. Os testes
 * montam o que a execucao precisa e deixam o resto de fora.
 */
export interface GeneralAgentEnvironment {
  /** Os papeis (ADR 0051): instrucoes, capabilities, MCPs, limite de turnos e compactacao de cada um. */
  roles: RoleCatalog;
  /** As skills de `skills/`, das quais cada papel lista as suas. */
  skills: SkillCatalog;
  /** Os servidores MCP externos (`config/mcp.json`); sem ele, a capability `mcp` sobe sem servidor e o log diz `not_configured`. */
  mcp?: McpRuntime;
  /** O `apps/mcp` (`BRAID_MCP_URL`): sem ele o papel segue sem as tools do app (`capability.unavailable`, ADR 0053). */
  appMcpUrl?: string;
  /** O segredo dos tokens por execucao (`AGENT_RUN_TOKEN_SECRET`) e a validade deles; sem ele o papel segue sem as tools do app. */
  runToken?: { secret: string; ttlMs?: number };
  /**
   * O emissor do auth (`AUTH_INTERNAL_URL`, ADR 0061). Com ele a chamada ao box leva o token do auth, de destino `computer`, e, com o
   * MCP do app pelo auth (`<AUTH_SERVICE_URL>/mcp`), as tools do app usam o de destino `app-mcp`. Sem ele vale o caminho anterior: o
   * token que o proprio worker assina (`appMcpUrl` com `runToken`, e o segredo do box).
   */
  runTokenIssuer?: RunTokenIssuer;
  authMcpUrl?: string;
  /**
   * Os boxes dos usuarios (ADR 0050, ADR 0057, ADR 0064): o `directory` e o box local do dono; `computers` e o computador de cada
   * pessoa na nuvem, que o auth liga e de onde vem o endereco (vale quando nao ha box local). Com um deles o `coder` ganha a
   * capability `workspace`; sem eles, sem box para aquele usuario, ou com o box fora do ar ao abrir a execucao, roda como
   * `researcher`. `retryMs` e quanto uma chamada espera o box voltar (padrao 30 s) e `connectTimeoutMs` o prazo de conectar ao
   * abrir; os prazos de `BoxTuning` e de `timing` so os testes mudam.
   */
  box?: { directory?: UserBoxDirectory; computers?: ComputerClient; timing?: Partial<ComputerTiming> } & BoxTuning;
  /** Prazo para conectar ao MCP do app e listar as tools. */
  appConnectTimeoutMs?: number;
  /** A compactacao das execucoes, por cima da do papel: so os testes a fixam, para compactar de verdade. */
  compaction?: Partial<CompactionSettings>;
}

export interface LoadGeneralAgentEnvironmentOptions {
  appMcpUrl?: string;
  /** O segredo mestre dos boxes (`AGENT_BOX_MASTER_SECRET`): sem ele e sem o auth nao ha box para ninguem. */
  boxMasterSecret?: string;
  /** O box no computador do dono (`AGENT_LOCAL_BOX_URL`, modo local). */
  localBoxUrl?: string;
  runTokenSecret?: string;
  runTokenTtlMs?: number;
  /** A porta interna do auth e o endereco interno dele (`WorkerEnv`): com o primeiro o box, e com os dois as tools do app, usam o token do auth. */
  authInternalUrl?: string;
  authServiceUrl?: string;
  /** O arquivo da credencial de servico do worker (ADR 0069), lido a cada pedido ao auth. */
  authCredentialFile?: string;
  /** De onde saem os `${VAR}` de `config/mcp.json` (`EXA_API_KEY`, `FIRECRAWL_API_KEY`, `GITHUB_MCP_TOKEN`, `AI_MEMORY_URL`...). */
  env?: Readonly<Record<string, string | undefined>>;
  mcpConfigFile?: string;
}

/**
 * Onde o `coder` trabalha: o box local do dono quando configurado; senao o computador de cada pessoa, que o auth liga e de onde vem
 * o endereco (so com a porta interna: sem ela ninguem os acorda).
 */
function boxOf(options: LoadGeneralAgentEnvironmentOptions): Pick<GeneralAgentEnvironment, "box"> {
  if (options.localBoxUrl) {
    if (!options.boxMasterSecret && !options.authInternalUrl) return {};
    const secret = options.boxMasterSecret ? { masterSecret: options.boxMasterSecret } : {};
    return { box: { directory: createUserBoxDirectory({ ...secret, localUrl: options.localBoxUrl }) } };
  }
  if (!options.authInternalUrl) return {};
  return {
    box: {
      computers: createComputerClient({
        url: options.authInternalUrl,
        ...(options.authCredentialFile ? { credentialFile: options.authCredentialFile } : {}),
      }),
    },
  };
}

/** Os catalogos de papeis e de skills da pasta do worker, conferidos um contra o outro; sem MCPs externos nem MCP do app. */
export function loadBaseEnvironment(): Pick<GeneralAgentEnvironment, "roles" | "skills"> {
  const roles = loadRoleCatalog();
  const skills = loadSkillCatalog();
  assertRoleSkills(roles, skills);
  return { roles, skills };
}

let base: GeneralAgentEnvironment | undefined;

/**
 * O ambiente de um worker que nao carregou o proprio (os testes, `createChatTurnHandler` sem `generalAgent`): so os papeis e as
 * skills, lidos uma vez. Sem MCPs externos nem MCP do app, o papel segue sem eles e o log diz `not_configured`.
 */
export function defaultGeneralAgentEnvironment(): GeneralAgentEnvironment {
  base ??= loadBaseEnvironment();
  return base;
}

/**
 * O ambiente de producao do agente geral: papeis, skills e `config/mcp.json` lidos na partida. Um arquivo que falta, uma skill
 * invalida ou uma skill de codigo num papel sem `workspace` derrubam a subida do worker, e nao a primeira execucao.
 */
export async function loadGeneralAgentEnvironment(options: LoadGeneralAgentEnvironmentOptions = {}): Promise<GeneralAgentEnvironment> {
  const base = loadBaseEnvironment();
  const { validateMcpServerConfig } = await loadPiMcp();
  const mcp: McpRuntime = {
    specs: readMcpConfigFile(options.mcpConfigFile ?? MCP_CONFIG_FILE, validateMcpServerConfig),
    env: options.env ?? process.env,
    cache: new ToolListCache(),
  };
  return {
    ...base,
    mcp,
    ...(options.appMcpUrl ? { appMcpUrl: options.appMcpUrl } : {}),
    ...(options.authInternalUrl
      ? {
          runTokenIssuer: createRunTokenIssuer({
            url: options.authInternalUrl,
            ...(options.authCredentialFile ? { credentialFile: options.authCredentialFile } : {}),
          }),
        }
      : {}),
    ...boxOf(options),
    ...(options.authInternalUrl && options.authServiceUrl
      ? { authMcpUrl: `${options.authServiceUrl.replace(/\/+$/, "")}/mcp` }
      : {}),
    ...(options.runTokenSecret ? { runToken: { secret: options.runTokenSecret, ...(options.runTokenTtlMs ? { ttlMs: options.runTokenTtlMs } : {}) } } : {}),
  };
}
