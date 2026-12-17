import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createWorkspacePaths } from "../workspace/paths";
import { loadRepositoryInstructions, type RepositoryInstructions } from "../workspace/repository-instructions";
import type { BoxTool } from "../workspace/tool";
import { createWorkspaceTools, type WorkspaceTools } from "../workspace/workspace-tools";
import { type CallResult, Journal } from "./journal";
import { Leases } from "./leases";
import { ensureState, fileKey, projectFolder, STATE_FOLDER, statePaths, type StatePaths } from "./state";

/** O que o modelo recebe quando o box reiniciou com a chamada no ar: o comando pode ter rodado, e o resultado se perdeu. */
export const INTERRUPTED_MESSAGE = "A chamada foi interrompida por um reinício do box; o resultado é desconhecido: confira o estado antes de repetir.";

export interface BoxOptions {
  /** `WORKSPACE_ROOT`: cada projeto tem uma pasta aqui, e o estado do box fica em `.box/`. */
  workspaceRoot: string;
  /** Depois de tanto tempo sem chamada a posse de uma execucao vence (`AGENT_BOX_IDLE_MS`). */
  idleMs: number;
  /** O teto global de execucoes com posse viva (`AGENT_BOX_MAX_RUNS`). */
  maxRuns: number;
  /** O ambiente de onde o `bash` herda (a lista de `safe-env.ts` ainda vale). Padrao: o do processo. */
  env?: Readonly<Record<string, string | undefined>>;
  /** O relogio; os testes o controlam para a posse vencer sem esperar 30 minutos. */
  now?: () => number;
  /** O nome desta vida do processo (o diario o usa para saber que um `running` ficou de um box anterior). Padrao: um UUID novo. */
  bootId?: string;
}

/** Quem chama e o que quer: tudo vem do token e do cabecalho, nunca de um argumento da ferramenta. */
export interface ToolCall {
  runId: string;
  projectId: string | undefined;
  name: string;
  args: unknown;
  /** O `idempotency-key` (`<runId>:<toolCallId>`). Sem ele a chamada roda sem diario. */
  key?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

interface Session {
  projectId: string;
  workspace: WorkspaceTools;
}

const failure = (text: string): CallResult => ({ content: [{ type: "text", text }], isError: true });

/**
 * O box (ADR 0050): executa as ferramentas do coder num workspace por projeto, uma execucao por vez em cada, com um diario por
 * chamada. Nao fala HTTP: `server.ts` autentica, entrega aqui o que o token afirma e devolve o resultado.
 *
 * A execucao de uma ferramenta pertence ao box, nao a requisicao: se o cliente fecha a conexao, a chamada com chave continua e o
 * resultado vai para o diario, onde a repeticao o encontra.
 */
export class Box {
  private readonly state: StatePaths;
  private readonly journal: Journal;
  private readonly leases: Leases;
  private readonly now: () => number;
  /** As chamadas com chave em andamento: uma repeticao espera a mesma promessa, em vez de rodar de novo. */
  private readonly byKey = new Map<string, Promise<CallResult>>();
  /** O que esta no ar de cada execucao, para o cancelamento. */
  private readonly active = new Map<string, Set<AbortController>>();
  private readonly sessions = new Map<string, Promise<Session>>();
  private definitions: Promise<ToolDefinition[]> | undefined;
  readonly bootId: string;

  constructor(private readonly options: BoxOptions) {
    this.now = options.now ?? Date.now;
    this.bootId = options.bootId ?? randomUUID();
    this.state = statePaths(options.workspaceRoot);
    this.journal = new Journal(this.state.journal, this.bootId, this.now);
    this.leases = new Leases({
      folder: this.state.leases,
      idleMs: options.idleMs,
      maxRuns: options.maxRuns,
      now: this.now,
      hasCallsInFlight: (runId) => (this.active.get(runId)?.size ?? 0) > 0,
    });
  }

  /** Cria a raiz do workspace e as pastas do estado. */
  async init(): Promise<void> {
    await ensureState(this.state);
  }

  /** As ferramentas que o box oferece (o `tools/list`), as mesmas para toda execucao. */
  toolDefinitions(): Promise<ToolDefinition[]> {
    this.definitions ??= (async () => {
      const catalog = await createWorkspaceTools({ root: join(this.options.workspaceRoot, STATE_FOLDER), spillDir: join(this.state.spill, "catalog") });
      return catalog.tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
    })();
    return this.definitions;
  }

  /**
   * Executa uma chamada. A mesma chave em andamento devolve a promessa da primeira; uma chave que ja acabou devolve o resultado do
   * diario; uma chave que ficou `running` de um box anterior devolve o erro de resultado desconhecido.
   */
  callTool(call: ToolCall, clientSignal?: AbortSignal): Promise<CallResult> {
    const { key } = call;
    if (key === undefined) return this.execute(call, clientSignal);
    const inFlight = this.byKey.get(key);
    if (inFlight) return inFlight;
    // Com chave, a chamada nao depende do cliente: o sinal da requisicao nao entra.
    const started = this.execute(call, undefined);
    this.byKey.set(key, started);
    const forget = () => this.byKey.delete(key);
    started.then(forget, forget);
    return started;
  }

  private async execute(call: ToolCall, clientSignal: AbortSignal | undefined): Promise<CallResult> {
    const { runId, key } = call;
    const folder = projectFolder(this.options.workspaceRoot, call.projectId);
    if ("error" in folder) return failure(folder.error);
    const projectId = call.projectId as string;

    if (key !== undefined) {
      const entry = await this.journal.read(runId, key);
      if (entry?.state === "done" && entry.result) return entry.result;
      // `running` e ninguem neste processo esperando por ela: so pode ser de um box que reiniciou (o `byKey` cobre o que vive aqui).
      if (entry?.state === "running") {
        const interrupted = failure(INTERRUPTED_MESSAGE);
        await this.journal.finish(runId, key, interrupted, entry.startedAt);
        return interrupted;
      }
    }

    const busy = await this.leases.acquire(projectId, runId);
    if (busy) return failure(busy);

    const session = await this.sessionOf(runId, projectId, folder.folder);
    const tool = session.workspace.tools.find((candidate) => candidate.name === call.name);
    if (!tool) return failure(`O box não tem a ferramenta "${call.name}".`);

    const controller = new AbortController();
    const onClientGone = () => controller.abort();
    clientSignal?.addEventListener("abort", onClientGone, { once: true });
    const calls = this.active.get(runId) ?? new Set<AbortController>();
    this.active.set(runId, calls);
    calls.add(controller);

    const startedAt = this.now();
    try {
      if (key !== undefined) await this.journal.start(runId, key);
      const result = await this.run(tool, call, controller.signal);
      if (key !== undefined) await this.journal.finish(runId, key, result, startedAt);
      return result;
    } finally {
      clientSignal?.removeEventListener("abort", onClientGone);
      calls.delete(controller);
      if (calls.size === 0) this.active.delete(runId);
      await this.leases.renew(projectId, runId);
    }
  }

  private async run(tool: BoxTool, call: ToolCall, signal: AbortSignal): Promise<CallResult> {
    try {
      const result = await tool.execute(call.key ?? `${call.runId}:${randomUUID()}`, call.args ?? {}, signal);
      return { content: result.content };
    } catch (error) {
      return failure(error instanceof Error ? error.message : String(error));
    }
  }

  private sessionOf(runId: string, projectId: string, folder: string): Promise<Session> {
    let session = this.sessions.get(runId);
    if (!session) {
      session = (async () => {
        await mkdir(folder, { recursive: true });
        // Uma pasta de saidas longas por execucao e por vida do box: `bash-001.log` de antes de um restart nao e sobrescrito, e o
        // modelo ainda le o arquivo de que a transcricao fala (a pasta da execucao inteira e de leitura).
        const runSpill = join(this.state.spill, fileKey(runId));
        const workspace = await createWorkspaceTools({ root: folder, env: this.options.env, spillDir: join(runSpill, this.bootId), readOnlyRoots: [runSpill] });
        return { projectId, workspace };
      })();
      this.sessions.set(runId, session);
      session.catch(() => this.sessions.delete(runId));
    }
    return session;
  }

  /** `POST /v1/runs/self/cancel`: mata o que a execucao tem no ar e larga a posse do projeto. */
  async cancelRun(runId: string, projectId: string | undefined): Promise<{ aborted: number; released: boolean }> {
    const calls = this.active.get(runId);
    const aborted = calls?.size ?? 0;
    for (const controller of calls ?? []) controller.abort();
    const session = await this.sessions.get(runId)?.catch(() => undefined);
    session?.workspace.killRunning();
    this.sessions.delete(runId);
    return { aborted, released: await this.releasePosse(runId, projectId) };
  }

  /** `POST /v1/runs/self/release`: so larga a posse (a execucao acabou); nao mexe no que esteja no ar. */
  async releaseRun(runId: string, projectId: string | undefined): Promise<{ released: boolean }> {
    this.sessions.delete(runId);
    return { released: await this.releasePosse(runId, projectId) };
  }

  private async releasePosse(runId: string, projectId: string | undefined): Promise<boolean> {
    return projectId === undefined ? false : this.leases.release(projectId, runId);
  }

  /** `GET /v1/workspace/instructions`: o `AGENTS.md` (ou `CLAUDE.md`) do repositorio no workspace do projeto, se houver. */
  async repositoryInstructions(projectId: string | undefined): Promise<RepositoryInstructions | undefined> {
    const folder = projectFolder(this.options.workspaceRoot, projectId);
    if ("error" in folder) return undefined;
    try {
      return await loadRepositoryInstructions(await createWorkspacePaths({ root: folder.folder }));
    } catch {
      // O projeto ainda nao tem pasta (nenhuma chamada de ferramenta ate agora): nao ha instrucoes.
      return undefined;
    }
  }
}
