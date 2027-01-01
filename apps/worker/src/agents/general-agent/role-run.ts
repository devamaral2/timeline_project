import { type AgentCapability, type AgentRunSetup, type AnyAgentTool, compactionForWindow, isSmallWindow, LeaseLostError, type ResolvedModel, RunCancelledError, SUB_AGENT_CAPABILITY, WorkerShutdownError } from "@repo/agents";
import type { ContentOrigin } from "@repo/contracts";
import type { AgentRole, RoutedAgent } from "@repo/contracts/agent-runs";
import type { RunTokenRole } from "@repo/runtime/auth-run-token";
import { ASK_USER_CAPABILITY } from "../chat-turn/ask-user/ask-user";
import { acquireComputer, type ComputerUpdate, type ComputerUse } from "../computer/acquire-computer";
import type { AskForApproval } from "../external-writes/approval";
import type { ExternalWriteEntry } from "../external-writes/gate";
import type { InternetSource } from "../injection-guard/guard";
import type { Helper } from "../model-choice/helper";
import { fetchWithRunCredential, openRunCredential, type RunCredential } from "../run-token/run-credential";
import { type RunTokenIssuer, type RunTokenLease, RunTokenRefusedError } from "../run-token/run-token-issuer";
import { APP_CAPABILITY, createAppCapability } from "./capabilities/app";
import { createCapabilityCatalog, WEB_ACCESS_CAPABILITY, WORKSPACE_CAPABILITY } from "./capabilities/catalog";
import type { TouchedEntity } from "./capabilities/touched";
import { type BoxSession, openBox } from "./capabilities/workspace";
import { CODEMODE_CAPABILITY, CODEMODE_TOOL, createCodemodeCapability } from "./codemode/capability";
import type { GeneralAgentEnvironment } from "./environment";
import { type RunFeatures, runFeatures } from "./features/run-features";
import { createMcpCapability, MCP_CAPABILITY, type McpKeys, type McpUpdate } from "./mcp/capability";
import { serversOf } from "./mcp/runtime";
import { type AppliedRole, applyRole, type DowngradeReason, resolveRoleCompaction } from "./roles/catalog";
import { createSkillsCapability, SKILLS_CAPABILITY } from "./skills/capability";
import { fitSmallWindow, TOOL_DETAILS_CAPABILITY } from "./small-window";
import type { Skill } from "./skills/skills";

/**
 * O que o papel conta ao log da execucao: na montagem, o papel que coube e o que ficou de fora (`capability.unavailable`,
 * `mcp.connected`); no meio dela, uma ferramenta da tela que espera a pessoa (`screen.wait`, #438) e cada escrita num servico
 * externo, liberada ou retida (`external.write`, ADR 0095).
 */
export type RoleUpdate =
  | McpUpdate
  | { type: "role.applied"; requested: AgentRole; applied: AgentRole; reason: string }
  | { type: "screen.wait"; state: "waiting" | "resumed" }
  | ({ type: "external.write" } & ExternalWriteEntry);

export interface MountRoleOptions {
  environment: GeneralAgentEnvironment;
  /** O acesso de quem responde (`recordedResponder`). O papel que roda pode ser outro: `applyRole` o diz. */
  requested: AgentRole;
  /** O agente da pessoa que responde: o nome e o "Como trabalhar" dele entram depois das regras do papel. */
  agent?: Pick<RoutedAgent, "name" | "how">;
  /** O que a pessoa deixou esse agente usar (`runFeatures`); sem valor, tudo o que o papel oferece. */
  features?: RunFeatures;
  /** As skills que ela instalou e ligou nele (ADR 0097), alem das do papel. */
  installedSkills?: readonly Skill[];
  /** O `ask_user` do turno (`chat-turn/ask-user`); sem ele (execucao sem conversa) o papel fica sem a capability. */
  askUser: AgentCapability | undefined;
  /** Abre o pedido de aprovacao de uma escrita que pergunta (ADR 0095); sem ele (execucao sem conversa) ela fica retida. */
  askForApproval?: AskForApproval;
  /**
   * As capabilities do turno de conversa que nao sao do papel (as ferramentas da conversa, a tarefa agendada): entram ativas depois
   * das do papel, e fora do codemode (o script so chama as tools que o papel lista).
   */
  extras?: readonly AgentCapability[];
  /** O modelo da execucao ja resolvido pelo worker, no esforco escolhido. */
  model: Pick<ResolvedModel, "model" | "streamFn">;
  /** O Subagente da pessoa, para quem o papel delega (`model-choice/helper`). */
  helper: Pick<Helper, "capability">;
  run: { id: string; userId: string; projectId?: string | null };
  /** A porta das chaves desta execucao (spec #435): os MCPs externos que pedem chave usam a de quem e dona dela. */
  keys: McpKeys;
  signal: AbortSignal;
  /** O box ja obtido (`acquireRoleBox`); sem ele, quem monta o obtem aqui. */
  box?: RoleBox;
  /** Grava o que mudou no computador (`computer.state`), quando e a montagem que o pede. */
  recordComputer?(update: ComputerUpdate): Promise<void>;
  /**
   * A conferencia de conteudo (spec #432): a web, os MCPs externos, o navegador, o terminal e os arquivos do box passam por ela
   * antes do modelo.
   */
  guardInternet: (capability: AgentCapability, source: InternetSource, only?: (tool: AnyAgentTool) => boolean) => AgentCapability;
  /** A mesma conferencia para o `AGENTS.md` do repositorio, que entra no prompt e nao numa tool (`TurnContext.screenContent`). */
  screenContent: (text: string, origin: ContentOrigin) => Promise<string | undefined>;
  /** Grava no log da execucao o que a montagem conta; chamado em ordem, e a montagem espera por cada gravacao. */
  record(update: RoleUpdate): Promise<void>;
  /** Grava o que as tools do app tocaram (`entity.touched`), como o `domain-capability` grava (`storeRunUpdates`). */
  recordTouched(entities: readonly TouchedEntity[]): Promise<void>;
}

/** O que o papel entrega ao `runAgent`: o prompt, as capabilities na ordem fixa, os limites e a compactacao do papel. */
export type RoleSetup = Pick<AgentRunSetup, "model" | "streamFn" | "instructions" | "capabilities" | "active" | "maxTurns" | "compaction">;

export interface MountedRole {
  readonly role: AppliedRole;
  readonly setup: RoleSetup;
  /** As skills que o agente tem nesta execucao, pelo nome. */
  readonly skills: readonly string[];
  /** Os servidores MCP que conectaram. */
  readonly servers: readonly string[];
  /**
   * Aborta quando o auth recusa a pessoa no meio (ADR 0061), com o motivo para a tela e sem nova tentativa: quem roda o laco o
   * junta ao sinal da execucao. Sem token do auth, nao ha.
   */
  readonly refused?: AbortSignal;
  /** Fecha o que a montagem abriu (as conexoes dos MCPs e do app). Idempotente; o laco ja a chama ao fim, e quem monta a chama se o laco nao chegou a rodar. */
  dispose(): Promise<void>;
  /**
   * Diz ao box como a execucao acabou (ADR 0050); sem box, nao faz nada. `error` e o que o laco lancou, ou nada quando ele
   * terminou. O cancelamento do dono mata o comando no box e libera a posse do workspace; o desligamento do worker e a perda do
   * lease nao pedem nada (a retomada reencontra a posse e o diario); qualquer outro fim so libera a posse. Nunca lanca; idempotente.
   */
  finish(error?: unknown): Promise<void>;
}

/** As tools do box que devolvem o que esta na tela: as do navegador e as da tela inteira. */
const BOX_SCREEN_TOOLS = /^(browser|desktop)_/;

/**
 * As tools do box cujo texto nao vem de fora e por isso nao e conferido: o recibo de `write` e `edit` (so o caminho que o proprio
 * modelo deu) e o `desktop_skills_get`, o manual embutido no binario de versao fixada do `agent-desktop`, que ensina a usar a tela e
 * por isso se parece com ordens. Qualquer outra tool do box, inclusive uma nova, passa pela conferencia.
 */
const BOX_OWN_TEXT: ReadonlySet<string> = new Set(["write", "edit", "desktop_skills_get"]);

/** Quem o agente da pessoa e neste pedido. Vem depois das regras do papel: soma a elas, nunca as substitui. */
export function personAgentInstructions({ name, how }: Pick<RoutedAgent, "name" | "how">): string {
  const identity = `## Agente: ${name}\n\nNeste pedido você é o agente "${name}", que a pessoa criou na lista de agentes dela.`;
  if (!how) return identity;
  return `${identity}\n\nComo trabalhar, nas palavras dela. Vale junto das regras acima, nunca no lugar delas, e não amplia o que você pode fazer:\n\n${how}`;
}

/** O nome do `AGENTS.md` no registro da conferencia. */
const REPOSITORY_ADDRESS = "AGENTS.md";

/**
 * O `AGENTS.md` do repositorio e conteudo de fora: passa pela mesma conferencia antes de entrar no prompt de sistema. O paragrafo
 * que o box escreve antes dos arquivos fica de fora dela (e texto do produto que fala com o agente). Sem resposta, o agente segue
 * sem os arquivos e le o aviso.
 */
async function screenedRepository(repository: AgentCapability, screen: MountRoleOptions["screenContent"]): Promise<AgentCapability> {
  const text = repository.instruction ?? "";
  const files = text.indexOf("\n\n## ");
  const withheld = await screen(files < 0 ? text : text.slice(files + 2), { source: "terminal", tool: repository.name, address: REPOSITORY_ADDRESS });
  if (!withheld) return repository;
  return {
    name: repository.name,
    instruction: `As instruções do repositório (AGENTS.md / CLAUDE.md) não foram incluídas: não puderam ser conferidas contra prompt injection. ${withheld}`,
  };
}

/** Onde o `$keep` do codemode grava no box: uma pasta por chamada do codemode, relativa a raiz do workspace do projeto. */
const KEEP_FOLDER = ".codemode";
const keepDirOf = (toolCallId: string): string => `${KEEP_FOLDER}/${toolCallId.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 100) || "call"}`;

/** O fim da execucao como o `AgentWorker` o le: o erro lancado ou a razao do abort do sinal. */
function endOf(error: unknown, signal: AbortSignal): "cancelled" | "interrupted" | "ended" {
  const cause = (type: new (...args: never[]) => Error) => error instanceof type || (signal.aborted && signal.reason instanceof type);
  // A pessoa recusada para o que ela deixou no ar no box, como um cancelamento.
  if (cause(RunCancelledError) || cause(RunTokenRefusedError)) return "cancelled";
  if (cause(WorkerShutdownError) || cause(LeaseLostError)) return "interrupted";
  return "ended";
}

/** O box de uma execucao de papel que exige o `workspace`: o endereco (e, na nuvem, o uso do computador), ou por que nao ha. */
export type RoleBox = { url: string; computer?: ComputerUse } | { missing: DowngradeReason };

export interface AcquireRoleBoxOptions {
  environment: GeneralAgentEnvironment;
  requested: AgentRole;
  run: { id: string; userId: string; projectId?: string | null };
  signal: AbortSignal;
  recordComputer?(update: ComputerUpdate): Promise<void>;
  /** O ultimo `computer.state` que esta execucao gravou. */
  previousComputer?: ComputerUpdate;
}

/**
 * O box do papel pedido, antes da montagem; nada quando o papel nao o exige. Na nuvem e o computador da pessoa (ADR 0064): pede ao
 * auth e espera ele ligar; sem vaga, lanca `RunDeferredError` e a execucao volta a fila. Quem obteve um box com computador o encerra
 * (`MountedRole.finish`, ou `closeRoleBox` se nao chegou a montar).
 */
export async function acquireRoleBox(options: AcquireRoleBoxOptions): Promise<RoleBox | undefined> {
  const { environment: env, run, signal } = options;
  if (!env.roles.get(options.requested).requires?.includes("workspace")) return undefined;
  if (!env.box || !run.projectId) return { missing: "no_workspace" };
  const local = env.box.directory?.resolve(run.userId);
  if (local) return env.runTokenIssuer ? local : { missing: "no_workspace" };
  // O computador so aceita o token do auth aqui: sem o emissor o worker nao teria o que mandar a ele.
  if (!env.box.computers || !env.runTokenIssuer) return { missing: "no_workspace" };
  const computer = await acquireComputer({
    client: env.box.computers,
    userId: run.userId,
    runId: run.id,
    signal,
    record: async (update) => options.recordComputer?.(update),
    ...(options.previousComputer ? { previous: options.previousComputer } : {}),
    ...(env.box.timing ? { timing: env.box.timing } : {}),
  });
  if (computer === "unmanaged") return { missing: "no_workspace" };
  if (!computer) return { missing: "box_unavailable" };
  return { url: computer.url, computer };
}

/** Encerra o uso do computador como a execucao acabou; a interrompida so para de renovar, e a retomada o reencontra. */
export async function closeRoleBox(box: RoleBox | undefined, error: unknown, signal: AbortSignal): Promise<void> {
  if (!box || "missing" in box || !box.computer) return;
  if (endOf(error, signal) === "interrupted") box.computer.stop();
  else await box.computer.release();
}

/**
 * O que uma execucao do agente geral usa, montado no worker (ADR 0050, ADR 0051): aplica o papel escolhido pela roteadora, escolhe as
 * capabilities dele na ordem fixa do catalogo (a ordem do prompt, e portanto do cache), conecta os MCPs externos do papel, monta o
 * codemode com as tools das capabilities ativas e, por ultimo, a lista de skills. A capability `app` e o MCP do app (ADR 0053) com o
 * token por execucao que o worker assina; sem o endereco ou sem o segredo o papel segue sem as tools do app e o log diz por que.
 *
 * O `coder` ganha as maos no box do usuario da execucao (ADR 0050, ADR 0057): a capability `workspace` e o `AGENTS.md` do repositorio,
 * que fecha o prompt depois das skills. O endereco do box e o que o auth responde ao ligar o computador da pessoa, ou o do box local
 * (`acquireRoleBox`, ADR 0064). O token do coder e o que o
 * auth assina para a execucao, de destino `computer`, renovado enquanto ela vive (ADR 0061); sem o auth, o anterior, assinado com o
 * segredo daquele box. O box de outro usuario nao aceita nenhum dos dois. Sem box para o usuario ou sem projeto, ou com o box
 * fora do ar (ou recusando o token) ao abrir a execucao, o papel que exige o `workspace` roda como `researcher`, com `role.applied`
 * (`no_workspace` ou `box_unavailable`) e um aviso no prompt.
 */
export async function mountRole(options: MountRoleOptions): Promise<MountedRole> {
  const { environment: env, run, signal } = options;

  // O box so abre para o papel que o exige: o organizador e o researcher nunca dependem dele.
  let box: BoxSession | undefined;
  // O token do auth para o computador (ADR 0061), um arrendamento por execucao, fechado depois do ultimo pedido ao box.
  let lease: RunTokenLease | undefined;
  let missing: DowngradeReason | undefined;
  const roleBox = options.box ?? (await acquireRoleBox(options));
  if (roleBox && "missing" in roleBox) missing = roleBox.missing;
  else if (roleBox) {
    const { directory: _directory, computers: _computers, timing: _timing, ...tuning } = env.box ?? {};
    // O box confere o dono, o papel e o projeto no token: o workspace e o do projeto da execucao, nunca um argumento da tool.
    const currentLease = env.runTokenIssuer?.lease({ userId: run.userId, runId: run.id, projectId: run.projectId ?? null, role: "coder", destination: "computer" });
    lease = currentLease;
    try {
      if (!currentLease) throw new Error("no run token issuer");
      box = await openBox({
        ...tuning,
        url: roleBox.url,
        token: () => (currentLease as RunTokenLease).token(),
        runId: run.id,
        onScreenWait: (waiting) => options.record({ type: "screen.wait", state: waiting ? "waiting" : "resumed" }),
      });
    } catch (error) {
      lease?.close();
      await closeRoleBox(roleBox, error, signal);
      // A pessoa recusada nao vira um papel menor: a execucao acaba aqui, sem nova tentativa.
      if (error instanceof RunTokenRefusedError) throw error;
      missing = "box_unavailable";
    }
  }
  const finish = async (error?: unknown) => {
    const session = box;
    box = undefined;
    if (session) {
      const end = endOf(error, signal);
      if (end === "cancelled") await session.cancel();
      else if (end === "ended") await session.release();
    }
    lease?.close();
    await closeRoleBox(roleBox, error, signal);
  };

  try {
    const mounted = await assembleRole(options, box, missing);
    // O computador e o MCP do app tem cada um o seu token: a recusa de qualquer um encerra a execucao.
    const refusals = [mounted.refused, box ? lease?.refused : undefined].filter((refusal) => refusal !== undefined);
    return { ...mounted, ...(refusals.length > 0 ? { refused: AbortSignal.any(refusals) } : {}), finish };
  } catch (error) {
    // A montagem falhou depois de o box abrir: a execucao vai acabar, e o workspace nao fica preso ate a posse vencer.
    await finish(error);
    throw error;
  }
}

/**
 * A capability `app` com o token do auth (ADR 0061): a credencial da execucao e aberta com o papel aplicado (ADR 0087), o primeiro token e
 * pedido antes de qualquer tool (a recusa encerra a execucao, o auth fora do ar a repete) e fechar a capability a fecha.
 */
async function openIssuedApp(
  options: MountRoleOptions,
  applied: AgentRole,
  issued: { issuer: RunTokenIssuer; url: string },
): Promise<{ capability: AgentCapability; credential: RunCredential }> {
  const { environment: env, run, signal } = options;
  const credential = openRunCredential(
    issued.issuer,
    { userId: run.userId, runId: run.id, projectId: run.projectId ?? null, role: applied, destination: "app-mcp" },
    { signal },
  );
  try {
    await credential.token();
    const app = await createAppCapability({
      url: issued.url,
      fetch: fetchWithRunCredential(credential),
      onUnauthorized: () => credential.renew(),
      runId: run.id,
      connectTimeoutMs: env.appConnectTimeoutMs,
      onTouched: (entities) => options.recordTouched(entities),
    });
    return { capability: { ...app, dispose: async () => credential.close() }, credential };
  } catch (error) {
    credential.close();
    // A recusa que chegou durante a montagem e o motivo, qualquer que tenha sido o erro do MCP.
    throw credential.refused.aborted ? (credential.refused.reason as Error) : error;
  }
}

/** O resto da montagem do papel, com o box ja aberto (ou o motivo de nao ter): capabilities, MCPs, codemode, skills e instrucoes do repositorio. */
async function assembleRole(options: MountRoleOptions, box: BoxSession | undefined, missing: DowngradeReason | undefined): Promise<Omit<MountedRole, "finish">> {
  const { environment: env, run, signal } = options;
  const role = applyRole(env.roles, options.requested, { workspace: box !== undefined, ...(missing ? { missing } : {}) });
  if (role.downgrade) {
    await options.record({ type: "role.applied", requested: role.requested, applied: role.applied, reason: role.downgrade.reason });
  }

  const features = options.features ?? runFeatures(options.requested, undefined);
  let names: string[] = [...role.definition.capabilities];
  // `ask_user` encerra o turno com uma pergunta: sem conversa a pessoa nao tem onde responder.
  const askUser = options.askUser && features.narrow(options.askUser);
  if (!askUser) names = names.filter((name) => name !== ASK_USER_CAPABILITY);

  const unavailable = async (name: string, reason: string) => {
    await options.record({ type: "capability.unavailable", name, reason });
    names = names.filter((candidate) => candidate !== name);
  };
  const issued = env.runTokenIssuer && env.authMcpUrl ? { issuer: env.runTokenIssuer, url: env.authMcpUrl } : undefined;
  if (names.includes(APP_CAPABILITY) && !issued) {
    // Sem o emissor do auth nao ha como abrir o MCP do app pelo auth. O papel segue sem as tools do app e o log diz por que.
    await unavailable(APP_CAPABILITY, "not_configured");
  }

  const opened: AgentCapability[] = [];
  const closeOpened = async () => {
    await Promise.allSettled(opened.map((capability) => capability.dispose?.()));
  };
  try {
    // As tools do app chegam por MCP, como o usuario da execucao, pelo auth e com o token dele, lido a cada pedido; uma recusa
    // do emissor encerra a execucao.
    let app: AgentCapability | undefined;
    let refused: AbortSignal | undefined;
    const guard = options.guardInternet;
    // O que a pessoa desligou inteiro sai tambem da lista de capabilities ativas, com a instrucao dela.
    const without = (name: string) => {
      names = names.filter((candidate) => candidate !== name);
    };
    // As tools que o app tem antes do corte: e por elas que se tira a repetida dos `extras`.
    let appTools: ReadonlySet<string> = new Set();
    if (names.includes(APP_CAPABILITY) && issued) {
      const { capability, credential } = await openIssuedApp(options, role.applied, issued);
      refused = credential.refused;
      opened.push(capability);
      // O que o app devolve (paginas salvas pela extensao, transcricoes, notas) pode ter vindo de terceiros: passa pela conferencia.
      app = features.narrow(guard(capability, "app"));
      appTools = new Set((capability.tools ?? []).map((tool) => tool.name));
      if (!app) without(APP_CAPABILITY);
    }

    const catalog = [
      ...createCapabilityCatalog(options.model, (capability) => features.narrow(guard(capability, "web")), options.helper).flatMap((capability) => features.narrow(capability) ?? []),
      ...(askUser ? [askUser] : []),
    ];
    for (const name of [WEB_ACCESS_CAPABILITY, SUB_AGENT_CAPABILITY]) if (!catalog.some((capability) => capability.name === name)) without(name);
    // O MCP do app ja traz as tools de agendar e da conversa (ADR 0053): a capability do worker de mesmo nome declararia a tool duas
    // vezes, e o laco recusa. Com o app, vale o do app (age pela API, como o usuario); sem ele, a do worker segue.
    const extras = (options.extras ?? [])
      .filter((capability) => !(capability.tools ?? []).some((tool) => appTools.has(tool.name)))
      .flatMap((capability) => features.narrow(capability) ?? []);

    // Os servidores MCP do papel conectam antes do laco (as tools sao um vetor fixo) e fecham no fim, qualquer que seja ele.
    let mcp: AgentCapability | undefined;
    const servers: string[] = [];
    // O agente que nao usa o computador guarda os servidores e as skills do papel dele. O desligado nem conecta.
    const offers = features.offersRole ? env.roles.get(features.offersRole) : role.definition;
    if (!offers.mcpServers.some(features.allowsServer)) without(MCP_CAPABILITY);
    if (names.includes(MCP_CAPABILITY)) {
      const updates: McpUpdate[] = [];
      const runtime = env.mcp;
      if (!runtime) await options.record({ type: "capability.unavailable", name: MCP_CAPABILITY, reason: "not_configured" });
      mcp = await createMcpCapability(
        runtime
          ? {
              servers: serversOf(runtime, role.applied, offers.mcpServers).filter((server) => features.allowsServer(server.name)),
              allowTools: offers.mcpAllowTools,
              keys: options.keys,
              writes: {
                permissions: env.externalWrites?.permissionsOf?.(run.userId),
                githubApiUrl: env.externalWrites?.githubApiUrl,
                onWrite: (entry) => options.record({ type: "external.write", ...entry }),
                ask: options.askForApproval,
              },
              cache: runtime.cache,
              connectTimeoutMs: runtime.connectTimeoutMs,
              signal,
              onUpdate: (update) => updates.push(update),
            }
          : { servers: [], onUpdate: () => undefined },
      );
      opened.push(mcp);
      for (const update of updates) {
        await options.record(update);
        if (update.type === "mcp.connected" && update.tools > 0) servers.push(update.server);
      }
      // Os MCPs externos (busca, raspagem, GitHub) trazem conteudo de fora.
      mcp = guard(mcp, "mcp");
    }

    // O codemode se monta depois das outras: o script chama as tools das capabilities ATIVAS, nao as do catalogo inteiro. As do box
    // entram como as outras: o `bash` do script passa pela mesma trava de comando destrutivo do box (que e quem a aplica, o worker
    // nao a repete) e o `$keep` grava pelo `write` do box, numa pasta por chamada do codemode.
    // Do box passam pela conferencia o navegador (paginas da internet), a tela (o `desktop_*` le essas paginas e os programas), a saida
    // do terminal e o que se le dos arquivos: sem isso, um arquivo baixado e depois lido escaparia dela.
    const boxWorkspace = names.includes(WORKSPACE_CAPABILITY) && box ? features.narrow(box.workspace) : undefined;
    if (!boxWorkspace) without(WORKSPACE_CAPABILITY);
    const external = (tool: AnyAgentTool) => !BOX_OWN_TEXT.has(tool.name);
    const workspace = boxWorkspace
      ? guard(
          guard(boxWorkspace, "browser", (tool) => external(tool) && BOX_SCREEN_TOOLS.test(tool.name)),
          "terminal",
          (tool) => external(tool) && !BOX_SCREEN_TOOLS.test(tool.name),
        )
      : undefined;
    let codemode: AgentCapability | undefined;
    // Ele repete a declaracao de todas as tools no prompt: numa janela pequena, o modelo as chama direto.
    const small = isSmallWindow(options.model.model.contextWindow);
    if (small || !features.allowsTool(CODEMODE_TOOL)) without(CODEMODE_CAPABILITY);
    if (names.includes(CODEMODE_CAPABILITY)) {
      const others = [...catalog, ...(app ? [app] : []), ...(mcp ? [mcp] : []), ...(workspace ? [workspace] : [])];
      codemode = await createCodemodeCapability({
        capabilities: others.filter((capability) => names.includes(capability.name)),
        // O `$keep` grava pelo `write` do box: sem ele, diz o que falta.
        ...(workspace && features.allowsTool("write") ? { keepDir: keepDirOf } : {}),
        ...(workspace && box ? { screenWait: box.screenWait } : {}),
      });
      opened.push(codemode);
    }

    // As skills entram por ultimo: a lista vem depois das instrucoes de todas as capabilities. Primeiro as do papel, e a instalada
    // com o nome de uma delas (que entrou no app depois) perde. A que tem scripts precisa do computador, e a que diz de
    // que ferramenta depende, dela.
    const mounted = [...catalog, ...(app ? [app] : []), ...extras, ...(mcp ? [mcp] : []), ...(workspace ? [workspace] : [])];
    const has = (tool: string) => mounted.some((capability) => capability.tools?.some(({ name }) => name === tool));
    const ofRole = offers.skills.filter(features.allowsSkill).map((name) => env.skills.get(name) as Skill);
    const usable = [...ofRole, ...(options.installedSkills ?? []).filter(({ name }) => !env.skills.get(name))].filter(
      (skill) => (!skill.hasScripts || workspace !== undefined) && (!skill.requiresTool || has(skill.requiresTool)),
    );
    const skills = usable.length > 0 ? createSkillsCapability({ skills: usable }) : undefined;

    // O `AGENTS.md` do repositorio do workspace e a ultima coisa do prompt, depois das skills (so com o `workspace` ativo).
    const repository = workspace && box?.repository && features.allowsTool("read") ? await screenedRepository(box.repository, options.screenContent) : undefined;

    const all = [
      ...catalog,
      ...(app ? [app] : []),
      ...extras,
      ...(mcp ? [mcp] : []),
      ...(workspace ? [workspace] : []),
      ...(codemode ? [codemode] : []),
      ...(skills ? [skills] : []),
      ...(repository ? [repository] : []),
    ];
    const capabilities = small ? await fitSmallWindow(all) : all;
    const setup: RoleSetup = {
      model: options.model.model,
      streamFn: options.model.streamFn,
      instructions: [role.instructions, options.agent && personAgentInstructions(options.agent), features.note].filter(Boolean).join("\n\n"),
      capabilities,
      // A ordem do prompt e a de `active` (papel, depois as capabilities nesta ordem, que e fixa por papel).
      active: [
        ...names,
        ...extras.map((capability) => capability.name),
        ...(skills ? [SKILLS_CAPABILITY] : []),
        ...(repository ? [repository.name] : []),
        ...(capabilities.some((capability) => capability.name === TOOL_DETAILS_CAPABILITY) ? [TOOL_DETAILS_CAPABILITY] : []),
      ],
      maxTurns: role.definition.maxTurns,
      compaction: compactionForWindow(resolveRoleCompaction(role.definition, env.compaction), options.model.model.contextWindow),
    };
    return { role, setup, skills: usable.map(({ name }) => name), servers, ...(refused ? { refused } : {}), dispose: closeOpened };
  } catch (error) {
    await closeOpened();
    throw error;
  }
}
