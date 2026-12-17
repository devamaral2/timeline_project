import {
  type AgentCapability,
  type AgentMessage,
  type AssistantMessage,
  type CompactionSettings,
  hasSpentTokens,
  ModelUnavailableError,
  RunCancelledError,
  RunFailedError,
  runLoop,
} from "@repo/agents/runtime";
import {
  type CancelMessage,
  encodeMessage,
  type EndMessage,
  PERSISTED_TIMEOUT_MS,
  parseWorkerMessage,
  type PersistedMessage,
  type ServiceMessage,
  type StartMessage,
  type TranscriptMessage,
} from "@repo/agents/service-protocol";
import type { RawData, WebSocket } from "ws";
import { APP_CAPABILITY, createAppCapability } from "./capabilities/app";
import { ASK_USER_CAPABILITY } from "./capabilities/ask-user";
import { createCapabilityCatalog, SERVICE_CAPABILITIES } from "./capabilities/catalog";
import { CODEMODE_CAPABILITY, createCodemodeCapability } from "./codemode/capability";
import { createMcpCapability, MCP_CAPABILITY } from "./mcp/capability";
import { type McpRuntime, serversOf } from "./mcp/runtime";
import { type ResolveModel, resolveModelFromEnvironment } from "./models";
import { createWorkspaceCapability, WORKSPACE_CAPABILITY } from "./workspace/capability";
import { loadRepositoryInstructions } from "./workspace/repository-instructions";
import { createKeepDir, createWorkspaceGuard } from "./workspace/codemode";
import { createWorkspacePaths, type WorkspacePaths } from "./workspace/paths";
import { createSkillsCapability, SKILLS_CAPABILITY } from "./skills/capability";
import { loadSkillCatalog, type Skill, type SkillCatalog } from "./skills/skills";
import { applyRole, type AppliedRole, loadRoleCatalog, resolveRoleCompaction, type RoleCatalog, type RoleEnvironment } from "./roles/catalog";

const REPOSITORY_INSTRUCTIONS_CAPABILITY = "repository-instructions";

export interface SessionOptions {
  /** Como o modelo sai do catalogo; nos testes, o provedor roteirizado. */
  resolveModel?: ResolveModel;
  /** Capabilities a mais que a execucao pode ativar pelo nome (testes). Nome repetido do catalogo e erro. */
  extraCapabilities?: (start: StartMessage) => readonly AgentCapability[];
  /** O endereco do `apps/mcp` (`BRAID_MCP_URL`): sem ele, o servico nao tem a capability `app` (ADR 0053). */
  appMcpUrl?: string;
  /** Prazo para conectar ao MCP do app e listar as tools. */
  appConnectTimeoutMs?: number;
  /** Quanto se espera o `persisted` de uma mensagem do assistente antes de encerrar com erro. */
  persistedTimeoutMs?: number;
  /** A compactacao das execucoes, por cima da do papel (ou do padrao do TDD num `start` sem papel): so os testes a fixam. */
  compaction?: Partial<CompactionSettings>;
  /** Os papeis (ADR 0051): instrucoes, capabilities, MCPs, limite de turnos e compactacao de cada um. Sem ele, os de `roles/`. */
  roles?: RoleCatalog;
  /** As skills de `skills/` (TDD item 5), das quais cada papel lista as suas; sem ele, as de `skills/`. */
  skills?: SkillCatalog;
  /** O que o servico oferece ao papel; sem o box (`workspace: false`, o padrao) o coder roda como researcher. */
  roleEnvironment?: RoleEnvironment;
  /**
   * `WORKSPACE_ROOT` e o diretorio de trabalho do coder (TDD item 8). Obrigatorio quando `roleEnvironment.workspace` e verdadeiro: so
   * com os dois o servico oferece a capability `workspace`.
   */
  workspace?: { root: string; cwd?: string; env?: Readonly<Record<string, string | undefined>> };
  /** Os servidores MCP externos (`config/mcp.json`); sem ele, a capability `mcp` sobe sem servidor nenhum. */
  mcp?: McpRuntime;
  log?: (message: string, error?: unknown) => void;
}

/** O worker nao confirmou a gravacao da mensagem a tempo: sem ela a retomada nao saberia que as ferramentas rodaram. */
export class PersistedTimeoutError extends Error {
  constructor(what: string, timeoutMs: number) {
    super(`The worker did not confirm that ${what} was persisted within ${timeoutMs} ms`);
    this.name = "PersistedTimeoutError";
  }
}

/** O worker fechou o socket antes de a execucao acabar. */
class SocketClosedError extends Error {
  constructor() {
    super("The worker closed the connection");
    this.name = "SocketClosedError";
  }
}

interface Waiter {
  resolve(): void;
  reject(error: unknown): void;
}

/**
 * Uma execucao no servico: a conversa de um WebSocket. Espera o `start`, roda o laco (`runLoop`, de `@repo/agents/runtime`) e
 * devolve ao worker as mensagens, as atualizacoes e o `end`. Nao guarda nada: o que a execucao precisa para continuar (a
 * transcricao) o worker grava, e a retomada e um `start` novo com ela.
 */
export function handleRunSocket(socket: WebSocket, options: SessionOptions = {}): void {
  const timeoutMs = options.persistedTimeoutMs ?? PERSISTED_TIMEOUT_MS;
  const resolveModel = options.resolveModel ?? resolveModelFromEnvironment;
  const controller = new AbortController();
  /** O que o worker ja confirmou gravado: `m<seq>` (mensagem) e `c<seq>` (compactacao), que contam separado. */
  const persisted = new Set<string>();
  const waiters = new Map<string, Waiter[]>();
  let started = false;
  let ended = false;

  const send = (message: ServiceMessage) => {
    if (socket.readyState !== socket.OPEN) throw new SocketClosedError();
    socket.send(encodeMessage(message));
  };

  const finish = (end: Omit<EndMessage, "type">) => {
    if (ended) return;
    ended = true;
    if (socket.readyState === socket.OPEN) {
      socket.send(encodeMessage({ type: "end", ...end }));
      socket.close(1000);
    }
  };

  /** Espera o `persisted` de `key`; recusa passado o prazo, no cancelamento e se o socket fechar. */
  const awaitAck = (key: string, what: string, signal: AbortSignal): Promise<void> => {
    if (persisted.has(key)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => settle(() => reject(new PersistedTimeoutError(what, timeoutMs))), timeoutMs);
      const onAbort = () => settle(() => reject(signal.reason));
      const settle = (action: () => void) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        const list = waiters.get(key)?.filter((waiter) => waiter !== entry);
        if (list && list.length > 0) waiters.set(key, list);
        else waiters.delete(key);
        action();
      };
      const entry: Waiter = { resolve: () => settle(resolve), reject: (error) => settle(() => reject(error)) };
      waiters.set(key, [...(waiters.get(key) ?? []), entry]);
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    });
  };
  const awaitPersisted = (seq: number, signal: AbortSignal) => awaitAck(`m${seq}`, `message ${seq}`, signal);
  const awaitCompactionPersisted = (seq: number, signal: AbortSignal) => awaitAck(`c${seq}`, `compaction ${seq}`, signal);

  const onPersisted = (message: PersistedMessage) => {
    const key = `${message.target === "compaction" ? "c" : "m"}${message.seq}`;
    persisted.add(key);
    for (const waiter of waiters.get(key) ?? []) waiter.resolve();
  };

  const onCancel = (message: CancelMessage) => {
    controller.abort(new RunCancelledError(message.reason ? `Run cancelled (${message.reason})` : undefined));
  };

  const roles = options.roles ?? loadRoleCatalog();
  const skills = options.skills ?? loadSkillCatalog();
  const roleEnvironment = options.roleEnvironment ?? { workspace: false };

  const mountMcp = (start: StartMessage, role?: AppliedRole) => {
    const runtime = options.mcp;
    if (!runtime) {
      send({ type: "update", update: { type: "capability.unavailable", name: MCP_CAPABILITY, reason: "not_configured" } });
      return createMcpCapability({ servers: [], env: {}, onUpdate: () => undefined });
    }
    return createMcpCapability({
      servers: serversOf(runtime, start, role?.definition.mcpServers),
      allowTools: role?.definition.mcpAllowTools,
      env: runtime.env,
      cache: runtime.cache,
      connectTimeoutMs: runtime.connectTimeoutMs,
      closeTimeoutMs: runtime.closeTimeoutMs,
      signal: controller.signal,
      onUpdate: (update) => send({ type: "update", update }),
    });
  };

  /** Um nome de capability que o servico nao ativa nesta execucao: o worker fica sabendo, e a execucao segue sem ela. */
  const unavailable = (name: string, reason: string) => send({ type: "update", update: { type: "capability.unavailable", name, reason } });

  const run = async (start: StartMessage) => {
    try {
      // Com papel (ADR 0051), o servico decide o que a execucao usa; sem ele, vale o que o worker mandou (o caminho de antes dos papeis).
      const role = start.role ? applyRole(roles, start.role, roleEnvironment) : undefined;
      if (role?.downgrade) {
        send({ type: "update", update: { type: "role.applied", requested: role.requested, applied: role.applied, reason: role.downgrade.reason } });
      }
      let names = role ? [...role.definition.capabilities] : start.capabilities;
      // `ask_user` encerra o turno com uma pergunta: sem conversa a pessoa nao tem onde responder, e o worker avisa.
      if (role && start.askUser === false) names = names.filter((name) => name !== ASK_USER_CAPABILITY);
      if (role && names.includes(APP_CAPABILITY)) {
        // O worker sem o segredo das execucoes nao manda o token, e o servico sem o MCP do app nao tem a capability: o papel segue sem as
        // tools do app, como o agente do servico seguia antes dos papeis, e o worker fica sabendo.
        const reason = !options.appMcpUrl ? "not_configured" : !start.mcpToken ? "no_token" : undefined;
        if (reason) {
          unavailable(APP_CAPABILITY, reason);
          names = names.filter((name) => name !== APP_CAPABILITY);
        }
      }
      const extras = options.extraCapabilities?.(start) ?? [];
      const hasWorkspace = roleEnvironment.workspace && options.workspace !== undefined;
      const known = [...SERVICE_CAPABILITIES, ...(options.appMcpUrl ? [APP_CAPABILITY] : []), ...(hasWorkspace ? [WORKSPACE_CAPABILITY] : [])] as string[];
      const unknown = names.filter((name) => !known.includes(name) && !extras.some((extra) => extra.name === name));
      if (unknown.length > 0) {
        return finish({ reason: "error", message: `The agent service has no capability "${unknown.join('", "')}"`, retryable: false });
      }
      let resolved: Awaited<ReturnType<ResolveModel>>;
      try {
        resolved = await resolveModel(start.model);
      } catch (error) {
        if (error instanceof ModelUnavailableError) return finish({ reason: "error", message: error.message, retryable: false });
        throw error;
      }

      // As tools do app chegam por MCP, como o usuario da execucao: sem o token dela o MCP nao sabe de quem agir.
      let app: AgentCapability | undefined;
      if (names.includes(APP_CAPABILITY)) {
        if (!start.mcpToken) {
          return finish({ reason: "error", message: "The start asks for the app capability without an mcpToken", retryable: false });
        }
        try {
          app = await createAppCapability({
            url: options.appMcpUrl as string,
            token: start.mcpToken,
            runId: start.runId,
            connectTimeoutMs: options.appConnectTimeoutMs,
            // O que a chamada criou ou editou vai ao worker, que o grava no log da execucao (P2).
            onTouched: (entities) => {
              for (const entity of entities) send({ type: "update", update: { type: "entity.touched", ...entity } });
            },
          });
        } catch (error) {
          return finish({ reason: "error", message: error instanceof Error ? error.message : String(error), retryable: true });
        }
      }

      const catalog = createCapabilityCatalog({
        model: resolved.model,
        streamFn: resolved.streamFn,
        onAsk: (question, toolCallId) => send({ type: "awaiting_user", question, toolCallId }),
      });
      // Os servidores MCP do papel conectam antes do laco (as tools sao um vetor fixo) e fecham no `finally`, qualquer que seja o
      // fim: nem o cancelamento nem um erro do montador pode deixar um processo stdio para tras.
      const mcp = names.includes(MCP_CAPABILITY) ? await mountMcp(start, role) : undefined;
      // O workspace (so no box) e, depois das skills, o AGENTS.md do repositorio: e o fim do prompt (TDD item 3.2). Monta-se antes do
      // codemode: o script chama as tools dele (e o `$keep` grava por `tools.write`).
      let workspace: AgentCapability | undefined;
      let repository: AgentCapability | undefined;
      let workspacePaths: WorkspacePaths | undefined;
      if (names.includes(WORKSPACE_CAPABILITY) && options.workspace) {
        // O `mcp` ja esta de pe (processos stdio) e o `finally` do laco ainda nao existe: se o workspace, os caminhos ou o `AGENTS.md`
        // lancam, ele fecha aqui antes de o erro subir (P9).
        try {
          workspace = await createWorkspaceCapability(options.workspace);
          workspacePaths = await createWorkspacePaths(options.workspace);
          const instructions = await loadRepositoryInstructions(workspacePaths);
          if (instructions) repository = { name: REPOSITORY_INSTRUCTIONS_CAPABILITY, instruction: instructions.text };
        } catch (error) {
          await mcp?.dispose?.();
          await workspace?.dispose?.();
          throw error;
        }
      }
      // O codemode se monta depois das outras: o script chama as tools das capabilities ATIVAS (nao as do catalogo inteiro), e o
      // `mcp` ja esta de pe (processos stdio): se a montagem falhar, ele fecha aqui, porque o `finally` do laco ainda nao existe.
      let codemode: AgentCapability | undefined;
      if (names.includes(CODEMODE_CAPABILITY)) {
        try {
          const others = [...catalog, ...(app ? [app] : []), ...extras, ...(mcp ? [mcp] : []), ...(workspace ? [workspace] : [])];
          codemode = await createCodemodeCapability({
            capabilities: others.filter((capability) => names.includes(capability.name)),
            // O script chama `bash` por fora do `beforeToolCall`: a mesma trava do comando destrutivo vale para ele (fase 9).
            guard: workspacePaths ? createWorkspaceGuard(workspacePaths) : undefined,
            // O `$keep` grava no workspace, dentro da raiz, numa pasta por chamada do codemode.
            keepDir: workspacePaths ? createKeepDir(workspacePaths) : undefined,
          });
        } catch (error) {
          await mcp?.dispose?.();
          await workspace?.dispose?.();
          throw error;
        }
      }
      // As skills do papel entram por ultimo: a lista vem depois das instrucoes de todas as capabilities (a ordem do prompt e a de
      // `active`, e o `assembleAgent` nao tem outro lugar depois delas).
      const skillsCapability =
        role && role.definition.skills.length > 0
          ? createSkillsCapability({ skills: role.definition.skills.map((name) => skills.get(name) as Skill) })
          : undefined;
      let rounds = 0;
      const outcome = await runLoop({
        model: resolved.model,
        streamFn: resolved.streamFn,
        instructions: role ? role.instructions : start.instructions,
        capabilities: [...catalog, ...(app ? [app] : []), ...extras, ...(mcp ? [mcp] : []), ...(codemode ? [codemode] : []), ...(skillsCapability ? [skillsCapability] : []), ...(workspace ? [workspace] : []), ...(repository ? [repository] : [])],
        // A ordem do prompt e a de `active` (papel, depois as capabilities nesta ordem, que e fixa por papel).
        active: [...names, ...(skillsCapability ? [SKILLS_CAPABILITY] : []), ...(repository ? [REPOSITORY_INSTRUCTIONS_CAPABILITY] : [])],
        messages: start.messages as AgentMessage[],
        prompt: start.prompt,
        maxTurns: role ? role.definition.maxTurns : start.maxTurns,
        turnsUsed: start.turnsUsed,
        sessionId: start.sessionId,
        signal: controller.signal,
        log: options.log,
        compaction: role ? resolveRoleCompaction(role.definition, options.compaction) : options.compaction,
        compactionSeed: start.compaction,
        sink: {
          message(seq, message) {
            send({ type: "message", seq, message: message as TranscriptMessage });
            if (message.role === "assistant" && hasSpentTokens(message as AssistantMessage)) {
              rounds += 1;
              const { usage } = message as AssistantMessage;
              send({
                type: "usage",
                purpose: "turn",
                round: rounds,
                usage: {
                  input: usage.input,
                  output: usage.output,
                  cacheRead: usage.cacheRead,
                  cacheWrite: usage.cacheWrite,
                  totalTokens: usage.totalTokens,
                  cost: usage.cost.total,
                },
              });
            }
          },
          update: (update) => send({ type: "update", update }),
          awaitPersisted,
          async compaction({ usage, ...entry }) {
            send({ type: "compaction", ...entry });
            send({ type: "usage", purpose: "compaction", usage: { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite, totalTokens: usage.totalTokens, cost: usage.cost.total } });
            await awaitCompactionPersisted(entry.seq, controller.signal);
          },
        },
      }).finally(() => mcp?.dispose?.());
      finish(
        outcome.turnLimitReached
          ? { reason: "turn_limit", ...(role ? { message: `The run reached the limit of ${role.definition.maxTurns} turns` } : {}) }
          : { reason: "done" },
      );
    } catch (error) {
      if (error instanceof RunCancelledError) return finish({ reason: "cancelled" });
      if (error instanceof SocketClosedError) return;
      if (error instanceof RunFailedError) return finish({ reason: "error", message: error.message, retryable: error.retryable });
      options.log?.("The run failed", error);
      finish({ reason: "error", message: error instanceof Error ? error.message : String(error), retryable: true });
    }
  };

  socket.on("message", (data: RawData) => {
    const message = parseWorkerMessage(data.toString());
    if (!message) return finish({ reason: "error", message: "The message is not part of the agent service protocol", retryable: false });
    switch (message.type) {
      case "start":
        if (started) return finish({ reason: "error", message: "The run was already started on this connection", retryable: false });
        started = true;
        void run(message);
        return;
      case "persisted":
        return onPersisted(message);
      case "cancel":
        return onCancel(message);
      case "answer":
        // Reservada: a resposta do dono a um `ask_user` abre a execucao seguinte, um `start` novo (ADR 0046).
        return;
    }
  });

  // O worker caiu ou fechou: nada mais do que o laco produz vai a lugar nenhum, entao ele para (e as ferramentas com ele).
  socket.on("close", () => {
    if (!ended) controller.abort(new SocketClosedError());
  });
  socket.on("error", (error) => options.log?.("The connection failed", error));
}
