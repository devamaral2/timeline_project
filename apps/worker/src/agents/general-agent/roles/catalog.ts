import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CompactionSettings } from "@repo/agents";
import { ROLES } from "@repo/contracts/agent-runs";

/** Os tres papeis do agente geral (ADR 0051): a lista dos contratos, na ordem do mais restrito ao mais amplo. */
export const ROLE_NAMES = ROLES;
export type RoleName = (typeof ROLE_NAMES)[number];

/** O que um papel pode exigir do ambiente. Hoje so o `workspace`: o coder so roda com o box do usuario (ADR 0050, ADR 0057). */
export type RoleRequirement = "workspace";

/**
 * Um papel (TDD item 3.1): o conjunto fechado de capabilities, MCPs, instrucoes e limites que uma execucao do agente geral
 * recebe. O worker so diz o nome (`start.role`); o resto e daqui, em codigo, versionado com o worker.
 */
export interface RoleDefinition {
  name: RoleName;
  /** `roles/<nome>/AGENTS.md`, lido na partida: abre o prompt do sistema, antes das instrucoes das capabilities. */
  instructions: string;
  /**
   * Os nomes das capabilities, na ordem em que as instrucoes delas entram no prompt (a ordem e fixa, por causa do cache). So as
   * que o worker ja tem: o `workspace` do coder (fase 9) e o `codemode` (fase 10) entram aqui quando existirem.
   */
  capabilities: readonly string[];
  /** Os servidores de `config/mcp.json` que a capability `mcp` conecta para este papel. O `braid` e da capability `app`, nunca daqui. */
  mcpServers: readonly string[];
  /** Por servidor, as tools que o papel usa (o nome do servidor, antes do prefixo). Sem entrada, todas as tools do servidor. */
  mcpAllowTools?: Readonly<Record<string, readonly string[]>>;
  /**
   * Os nomes das skills de `skills/` que o papel lista no prompt e carrega por `read_skill` (fase 6). Nao entram em `capabilities`:
   * o worker monta a capability `skills` por ultimo, depois das demais, quando a lista nao esta vazia. Na partida, `assertRoleSkills`
   * confere que existem e que uma com `scripts/` so esta num papel com `requires: ["workspace"]`.
   */
  skills: readonly string[];
  /** O limite de turnos da execucao (um turno e uma chamada ao modelo e as tools dela). */
  maxTurns: number;
  /** A compactacao do papel (TDD item 6.1); o que falta vale o padrao. */
  compaction: CompactionSettings;
  requires?: readonly RoleRequirement[];
}

/** O papel sem as instrucoes: o que o codigo decide. As instrucoes vem do arquivo. */
type RoleSpec = Omit<RoleDefinition, "name" | "instructions">;

/** A compactacao do TDD: 80% da janela do modelo; o coder guarda mais do fim intacto porque le arquivos e saidas de comandos. */
const COMPACTION = { enabled: true, thresholdPercent: 0.8, keepRecentTokens: 20_000, reserveTokens: 16_384 } satisfies CompactionSettings;

const ORGANIZADOR: RoleSpec = {
  capabilities: ["app", "ask-user"],
  mcpServers: [],
  skills: [],
  maxTurns: 40,
  compaction: COMPACTION,
};

const RESEARCHER_MCP = ["exa", "context7", "firecrawl"] as const;

/**
 * As telas dos containers de computer use (infra/computer-use): o `agent-desktop-box` e o `webtop`, cada um com o computer use pela
 * arvore de acessibilidade (`desktop`, `webtop`), o navegador que ja esta aberto na tela (`*-browser`) e um shell no container
 * (`*-shell`, a tool `shell`). O worker os alcanca por
 * `docker exec` no container de COMPUTER_USE_DESKTOP_CONTAINER / COMPUTER_USE_WEBTOP_CONTAINER; sem a variavel, o servidor fica de
 * fora (`missing_env`). Nada disso roda no host do worker.
 */
const SCREEN_MCP = ["desktop", "desktop-browser", "desktop-shell", "webtop", "webtop-browser", "webtop-shell"] as const;

/** Do agent-desktop (75 tools), so o laco de observar e agir: sem sandbox, sessoes, traces, notificacoes, clipboard e teclas presas. */
const DESKTOP_TOOLS = [
  "desktop_skills_get",
  "desktop_snapshot",
  "desktop_find",
  "desktop_get",
  "desktop_screenshot",
  "desktop_wait",
  "desktop_list_apps",
  "desktop_list_windows",
  "desktop_focus_window",
  "desktop_launch",
  "desktop_close_app",
  "desktop_click",
  "desktop_double_click",
  "desktop_right_click",
  "desktop_type",
  "desktop_set_value",
  "desktop_select",
  "desktop_toggle",
  "desktop_press",
  "desktop_scroll",
  "desktop_hover",
  "desktop_drag",
  "desktop_mouse_click",
] as const;

/** Do navegador da tela, a navegacao e a pagina: sem `browser_run_code_unsafe` (codigo no container), upload, rede e emulacao. */
const PAGE_TOOLS = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_find",
  "browser_click",
  "browser_type",
  "browser_fill_form",
  "browser_press_key",
  "browser_select_option",
  "browser_hover",
  "browser_handle_dialog",
  "browser_wait_for",
  "browser_take_screenshot",
  "browser_tabs",
  "browser_evaluate",
] as const;

const SCREEN_ALLOW_TOOLS = {
  desktop: DESKTOP_TOOLS,
  "desktop-browser": PAGE_TOOLS,
  "desktop-shell": ["shell"],
  webtop: DESKTOP_TOOLS,
  "webtop-browser": PAGE_TOOLS,
  "webtop-shell": ["shell"],
} as const satisfies Record<(typeof SCREEN_MCP)[number], readonly string[]>;

const RESEARCHER: RoleSpec = {
  capabilities: [...ORGANIZADOR.capabilities, "web-access", "sub-agent", "mcp", "codemode"],
  mcpServers: [...RESEARCHER_MCP, ...SCREEN_MCP],
  mcpAllowTools: SCREEN_ALLOW_TOOLS,
  skills: ["web-research"],
  maxTurns: 40,
  compaction: COMPACTION,
};

const CODER: RoleSpec = {
  // `workspace` (as tools de arquivo e shell, so no box). O AGENTS.md do repositorio nao e uma capability do papel: a sessao o poe por
  // ultimo no prompt, depois das skills, quando o `workspace` esta ativo.
  capabilities: [...RESEARCHER.capabilities, "workspace"],
  // O navegador sem tela do coder roda no box (as tools `browser_*` chegam pela capability `workspace`, ticket 417); os das telas
  // (`*-browser`) sao os dos containers de computer use, como no researcher.
  mcpServers: [...RESEARCHER.mcpServers, "github", "ai-memory"],
  mcpAllowTools: {
    ...SCREEN_ALLOW_TOOLS,
    // A memoria do dono e dele: o coder a consulta, nunca grava, apaga nem manda mensagem a outro projeto.
    "ai-memory": ["memory_query", "memory_read_page", "memory_recent", "memory_briefing", "memory_explore", "memory_status"],
  },
  skills: ["web-research"],
  maxTurns: 150,
  compaction: { ...COMPACTION, keepRecentTokens: 40_000 },
  requires: ["workspace"],
};

const SPECS: Record<RoleName, RoleSpec> = { organizador: ORGANIZADOR, researcher: RESEARCHER, coder: CODER };

/** Onde moram `roles/<papel>/AGENTS.md`: ao lado de `src` e de `dist` do worker, como `config/`, para o `tsx` e o worker compilado acharem o mesmo. */
export const ROLES_DIR = resolve(__dirname, "../../../../roles");

export interface RoleCatalog {
  get(name: RoleName): RoleDefinition;
}

export function createRoleCatalog(definitions: Record<RoleName, RoleDefinition>): RoleCatalog {
  return { get: (name) => definitions[name] };
}

/** Le as instrucoes dos tres papeis. Um arquivo que falta derruba a partida do worker, dizendo qual: sem ele o papel nao tem prompt. */
export function loadRoleCatalog(dir: string = ROLES_DIR): RoleCatalog {
  const definitions = Object.fromEntries(
    ROLE_NAMES.map((name) => {
      const file = resolve(dir, name, "AGENTS.md");
      let instructions: string;
      try {
        instructions = readFileSync(file, "utf8").trim();
      } catch (error) {
        throw new Error(`The instructions of the role "${name}" are missing: ${file}`, { cause: error });
      }
      return [name, { ...SPECS[name], name, instructions } satisfies RoleDefinition];
    }),
  ) as Record<RoleName, RoleDefinition>;
  return createRoleCatalog(definitions);
}

/** O que o ambiente do worker oferece a um papel. */
export interface RoleEnvironment {
  /** O box abriu para esta execucao: o worker tem a capability `workspace` (arquivos e shell no box, ADR 0050). */
  workspace: boolean;
  /** Sem `workspace`, por que: o box nao esta configurado (padrao) ou nao respondeu ao abrir a execucao. */
  missing?: DowngradeReason;
}

/** Por que o papel que exige o `workspace` rodou como `researcher`. */
export type DowngradeReason = "no_workspace" | "box_unavailable";

/** O papel que de fato roda: o pedido, ou o que o ambiente deixou no lugar dele (`downgrade` diz por que). */
export interface AppliedRole {
  requested: RoleName;
  applied: RoleName;
  definition: RoleDefinition;
  /** O prompt de papel desta execucao: as instrucoes do papel aplicado, mais o aviso quando o papel pedido nao coube. */
  instructions: string;
  downgrade?: { reason: DowngradeReason };
}

const NO_WORKSPACE_NOTE =
  "Nesta execução você não tem acesso a arquivos nem a um shell, mesmo que o pedido seja sobre código ou arquivos: diga isso à pessoa numa frase e faça só o que couber nas suas tools (pesquisa, leitura de páginas e o app).";

/**
 * Aplica o papel pedido ao ambiente (TDD 3.1): um papel que exige o `workspace` sem o box roda como `researcher`, e a execucao
 * diz isso com `role.applied` e com uma instrucao extra, para o modelo nao prometer o que nao tem.
 */
export function applyRole(catalog: RoleCatalog, requested: RoleName, environment: RoleEnvironment): AppliedRole {
  const wanted = catalog.get(requested);
  if (wanted.requires?.includes("workspace") && !environment.workspace) {
    const definition = catalog.get("researcher");
    return {
      requested,
      applied: "researcher",
      definition,
      instructions: `${definition.instructions}\n\n${NO_WORKSPACE_NOTE}`,
      downgrade: { reason: environment.missing ?? "no_workspace" },
    };
  }
  return { requested, applied: requested, definition: wanted, instructions: wanted.instructions };
}

/** A compactacao da execucao: a do papel, e por cima dela o que o worker fixa (os testes baixam o gatilho para compactar de verdade). */
export function resolveRoleCompaction(role: Pick<RoleDefinition, "compaction">, override: Partial<CompactionSettings> | undefined): CompactionSettings {
  return { ...role.compaction, ...override };
}
