import { resolve } from "node:path";
import type { CompactionSettings } from "@repo/agents";
import type { WritePermissionStore } from "@repo/domain";
import { GITHUB_API_URL } from "../external-writes/github-facts";
import type { WritePermissions } from "../external-writes/rule";
import { storedPermissions } from "../external-writes/stored-permissions";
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
  /**
   * O que a regra das escritas nos servicos externos (ADR 0095) recebe do ambiente. Ela vale com ou sem isto: sem `permissionsOf`
   * nenhuma escrita com chave do vault esta liberada, e sem `githubApiUrl` o que depende de consultar o GitHub tambem pergunta.
   */
  externalWrites?: {
    /** As permissoes de cada pessoa, lidas na hora da chamada. */
    permissionsOf?(userId: string): WritePermissions;
    githubApiUrl?: string;
  };
  /**
   * O emissor do auth (`AUTH_INTERNAL_URL`, ADR 0061). Com ele a chamada ao box leva o token do auth, de destino `computer`, e, com o
   * MCP do app pelo auth (`<AUTH_SERVICE_URL>/mcp`), as tools do app usam o de destino `app-mcp`. Sem ele o papel segue sem as tools
   * do app e sem computador.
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
  /** O box no computador do dono (`AGENT_LOCAL_BOX_URL`, modo local). */
  localBoxUrl?: string;
  /** A porta interna do auth e o endereco interno dele (`WorkerEnv`): com o primeiro o box, e com os dois as tools do app, usam o token do auth. */
  authInternalUrl?: string;
  authServiceUrl?: string;
  /** O arquivo da credencial de servico do worker (ADR 0069), lido a cada pedido ao auth. */
  authCredentialFile?: string;
  mcpConfigFile?: string;
  /** As permissoes gravadas no `app.db` (ADR 0095); sem elas nenhuma escrita com chave do vault esta liberada. */
  writePermissions?: WritePermissionStore;
}

/**
 * Onde o `coder` trabalha: o box local do dono quando configurado; senao o computador de cada pessoa, que o auth liga e de onde vem
 * o endereco (so com a porta interna: sem ela ninguem os acorda).
 */
function boxOf(options: LoadGeneralAgentEnvironmentOptions): Pick<GeneralAgentEnvironment, "box"> {
  if (options.localBoxUrl) {
    if (!options.authInternalUrl) return {};
    return { box: { directory: createUserBoxDirectory({ localUrl: options.localBoxUrl }) } };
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
    cache: new ToolListCache(),
  };
  return {
    ...base,
    mcp,
    externalWrites: {
      githubApiUrl: GITHUB_API_URL,
      ...(options.writePermissions ? { permissionsOf: storedPermissions(options.writePermissions) } : {}),
    },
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
  };
}
