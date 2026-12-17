import type { AgentCapability, AgentRunSetup, ResolvedModel } from "@repo/agents";
import type { AgentRole } from "@repo/contracts/agent-runs";
import { ASK_USER_CAPABILITY } from "../chat-turn/ask-user/ask-user";
import { signRunToken } from "../agent-service/run-token";
import { APP_CAPABILITY, createAppCapability } from "./capabilities/app";
import { createCapabilityCatalog } from "./capabilities/catalog";
import type { TouchedEntity } from "./capabilities/touched";
import { CODEMODE_CAPABILITY, createCodemodeCapability } from "./codemode/capability";
import type { GeneralAgentEnvironment } from "./environment";
import { createMcpCapability, MCP_CAPABILITY, type McpUpdate } from "./mcp/capability";
import { serversOf } from "./mcp/runtime";
import { type AppliedRole, applyRole, resolveRoleCompaction } from "./roles/catalog";
import { createSkillsCapability, SKILLS_CAPABILITY } from "./skills/capability";
import type { Skill } from "./skills/skills";

/** O que a montagem do papel conta ao log da execucao: o papel que coube e o que ficou de fora (`capability.unavailable`, `mcp.connected`). */
export type RoleUpdate = McpUpdate | { type: "role.applied"; requested: AgentRole; applied: AgentRole; reason: string };

export interface MountRoleOptions {
  environment: GeneralAgentEnvironment;
  /** O papel que o JEV escolheu (`recordedRole`). O papel que roda pode ser outro: `applyRole` o diz. */
  requested: AgentRole;
  /** O `ask_user` do turno (`chat-turn/ask-user`); sem ele (execucao sem conversa) o papel fica sem a capability. */
  askUser: AgentCapability | undefined;
  /**
   * As capabilities do turno de conversa que nao sao do papel (as ferramentas da conversa, a tarefa agendada): entram ativas depois
   * das do papel, e fora do codemode (o script so chama as tools que o papel lista).
   */
  extras?: readonly AgentCapability[];
  /** O modelo da execucao ja resolvido pelo worker, no esforco escolhido. */
  model: Pick<ResolvedModel, "model" | "streamFn">;
  run: { id: string; userId: string; projectId?: string | null };
  signal: AbortSignal;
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
  /** Fecha o que a montagem abriu (os processos stdio dos MCPs, as conexoes). Idempotente; o laco ja a chama ao fim, e quem monta a chama se o laco nao chegou a rodar. */
  dispose(): Promise<void>;
}

/**
 * O que uma execucao do agente geral usa, montado no worker (ADR 0050, ADR 0051): aplica o papel escolhido pelo JEV, escolhe as
 * capabilities dele na ordem fixa do catalogo (a ordem do prompt, e portanto do cache), conecta os MCPs externos do papel, monta o
 * codemode com as tools das capabilities ativas e, por ultimo, a lista de skills. A capability `app` e o MCP do app (ADR 0053) com o
 * token por execucao que o worker assina; sem o endereco ou sem o segredo o papel segue sem as tools do app e o log diz por que.
 *
 * Sem box neste worker: um papel que exige o `workspace` (o `coder`) roda como `researcher`, com `role.applied` e um aviso no prompt.
 */
export async function mountRole(options: MountRoleOptions): Promise<MountedRole> {
  const { environment: env, run, signal } = options;
  const role = applyRole(env.roles, options.requested, { workspace: false });
  if (role.downgrade) {
    await options.record({ type: "role.applied", requested: role.requested, applied: role.applied, reason: role.downgrade.reason });
  }

  let names: string[] = [...role.definition.capabilities];
  // `ask_user` encerra o turno com uma pergunta: sem conversa a pessoa nao tem onde responder.
  if (!options.askUser) names = names.filter((name) => name !== ASK_USER_CAPABILITY);

  const unavailable = async (name: string, reason: string) => {
    await options.record({ type: "capability.unavailable", name, reason });
    names = names.filter((candidate) => candidate !== name);
  };
  if (names.includes(APP_CAPABILITY)) {
    // O worker sem o `BRAID_MCP_URL` nao tem o MCP do app, e sem o segredo das execucoes nao assina o token: o papel segue sem as
    // tools do app (como o agente seguia antes dos papeis) e o log diz por que.
    const reason = !env.appMcpUrl ? "not_configured" : !env.runToken ? "no_token" : undefined;
    if (reason) await unavailable(APP_CAPABILITY, reason);
  }

  const opened: AgentCapability[] = [];
  const closeOpened = async () => {
    await Promise.allSettled(opened.map((capability) => capability.dispose?.()));
  };
  try {
    // As tools do app chegam por MCP, como o usuario da execucao: o token e assinado agora, com a validade contada de novo.
    let app: AgentCapability | undefined;
    if (names.includes(APP_CAPABILITY) && env.appMcpUrl && env.runToken) {
      app = await createAppCapability({
        url: env.appMcpUrl,
        token: signRunToken({
          secret: env.runToken.secret,
          ttlMs: env.runToken.ttlMs,
          userId: run.userId,
          runId: run.id,
          projectId: run.projectId,
          role: options.requested,
        }),
        runId: run.id,
        connectTimeoutMs: env.appConnectTimeoutMs,
        onTouched: (entities) => options.recordTouched(entities),
      });
      opened.push(app);
    }

    const catalog = [...createCapabilityCatalog(options.model), ...(options.askUser ? [options.askUser] : [])];
    // O MCP do app ja traz as tools de agendar e da conversa (ADR 0053): a capability do worker de mesmo nome declararia a tool duas
    // vezes, e o laco recusa. Com o app, vale o do app (age pela API, como o usuario); sem ele, a do worker segue.
    const appTools = new Set((app?.tools ?? []).map((tool) => tool.name));
    const extras = (options.extras ?? []).filter((capability) => !(capability.tools ?? []).some((tool) => appTools.has(tool.name)));

    // Os servidores MCP do papel conectam antes do laco (as tools sao um vetor fixo) e fecham no fim, qualquer que seja ele.
    let mcp: AgentCapability | undefined;
    if (names.includes(MCP_CAPABILITY)) {
      const updates: McpUpdate[] = [];
      const runtime = env.mcp;
      if (!runtime) await options.record({ type: "capability.unavailable", name: MCP_CAPABILITY, reason: "not_configured" });
      mcp = await createMcpCapability(
        runtime
          ? {
              servers: serversOf(runtime, role.applied, role.definition.mcpServers),
              allowTools: role.definition.mcpAllowTools,
              env: runtime.env,
              cache: runtime.cache,
              connectTimeoutMs: runtime.connectTimeoutMs,
              closeTimeoutMs: runtime.closeTimeoutMs,
              signal,
              onUpdate: (update) => updates.push(update),
            }
          : { servers: [], env: {}, onUpdate: () => undefined },
      );
      opened.push(mcp);
      for (const update of updates) await options.record(update);
    }

    // O codemode se monta depois das outras: o script chama as tools das capabilities ATIVAS, nao as do catalogo inteiro. Sem box
    // ainda nao ha `guard` nem `$keep`: o script nao chama `bash` nem grava arquivo.
    let codemode: AgentCapability | undefined;
    if (names.includes(CODEMODE_CAPABILITY)) {
      const others = [...catalog, ...(app ? [app] : []), ...(mcp ? [mcp] : [])];
      codemode = await createCodemodeCapability({ capabilities: others.filter((capability) => names.includes(capability.name)) });
      opened.push(codemode);
    }

    // As skills do papel entram por ultimo: a lista vem depois das instrucoes de todas as capabilities.
    const skills =
      role.definition.skills.length > 0
        ? createSkillsCapability({ skills: role.definition.skills.map((name) => env.skills.get(name) as Skill) })
        : undefined;

    const setup: RoleSetup = {
      model: options.model.model,
      streamFn: options.model.streamFn,
      instructions: role.instructions,
      capabilities: [...catalog, ...(app ? [app] : []), ...extras, ...(mcp ? [mcp] : []), ...(codemode ? [codemode] : []), ...(skills ? [skills] : [])],
      // A ordem do prompt e a de `active` (papel, depois as capabilities nesta ordem, que e fixa por papel).
      active: [...names, ...extras.map((capability) => capability.name), ...(skills ? [SKILLS_CAPABILITY] : [])],
      maxTurns: role.definition.maxTurns,
      compaction: resolveRoleCompaction(role.definition, env.compaction),
    };
    return { role, setup, dispose: closeOpened };
  } catch (error) {
    await closeOpened();
    throw error;
  }
}
