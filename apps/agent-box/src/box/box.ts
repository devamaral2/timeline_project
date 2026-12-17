import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBrowserTools } from "../browser/browser-tools";
import { type BrowserOptions, BrowserProcess, type BrowserToolDefinition } from "../browser/playwright-mcp";
import { createOutputSpill } from "../workspace/output";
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
  /** O navegador do coder (as tools `browser_*`, ticket #417): o Chromium que o Playwright MCP usa. */
  browser?: BrowserOptions;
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
  /** As tools do workspace e as `browser_*` desta execucao. */
  tools: BoxTool[];
}

/** O navegador de uma execucao: o processo (que so sobe na primeira chamada) e o projeto de que a posse depende. */
interface RunBrowser {
  projectId: string;
  process: BrowserProcess;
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
  /** Um navegador por execucao com posse: morre no `release`, no `cancel`, quando a posse vence parada e no `close`. */
  private readonly browsers = new Map<string, RunBrowser>();
  private definitions: Promise<ToolDefinition[]> | undefined;
  private browserCatalog: Promise<BrowserToolDefinition[]> | undefined;
  private sweeper: NodeJS.Timeout | undefined;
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
  async toolDefinitions(): Promise<ToolDefinition[]> {
    this.definitions ??= (async () => {
      const catalog = await createWorkspaceTools({ root: join(this.options.workspaceRoot, STATE_FOLDER), spillDir: join(this.state.spill, "catalog") });
      return catalog.tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
    })();
    const browser = (await this.browserDefinitions()).map(({ name, description, parameters }) => ({ name, description, parameters }));
    return [...(await this.definitions), ...browser];
  }

  /**
   * As tools do Playwright MCP, listadas uma vez por um processo de passagem (o `tools/list` dele nao abre o Chromium). Se nao
   * der para listar, o box oferece so as tools do workspace, e tenta de novo na proxima execucao.
   */
  private browserDefinitions(): Promise<BrowserToolDefinition[]> {
    this.browserCatalog ??= (async () => {
      // Uma pasta de passagem fora do workspace (o processo precisa de um `cwd`, e nada dele fica no volume).
      const folder = await mkdtemp(join(tmpdir(), "agent-box-browser-catalog-"));
      const probe = new BrowserProcess({ ...this.options.browser, folder, env: this.options.env ?? process.env });
      try {
        return await probe.listTools();
      } finally {
        await probe.close();
        await rm(folder, { recursive: true, force: true });
      }
    })().catch((error: unknown) => {
      this.browserCatalog = undefined;
      console.warn(`[agent-box] sem as tools do navegador: ${error instanceof Error ? error.message : String(error)}`);
      return [] as BrowserToolDefinition[];
    });
    return this.browserCatalog;
  }

  /**
   * Executa uma chamada. A mesma chave em andamento devolve a promessa da primeira; uma chave que ja acabou devolve o resultado do
   * diario; uma chave que ficou `running` de um box anterior devolve o erro de resultado desconhecido.
   */
  callTool(call: ToolCall): Promise<CallResult> {
    const { key } = call;
    // Nenhuma chamada depende do cliente: a conexao fechada nao aborta o comando (so `cancelRun` o faz). Sem chave a chamada
    // roda sem diario, e uma repeticao dela e outra chamada.
    if (key === undefined) return this.execute(call);
    const inFlight = this.byKey.get(key);
    if (inFlight) return inFlight;
    const started = this.execute(call);
    this.byKey.set(key, started);
    const forget = () => this.byKey.delete(key);
    started.then(forget, forget);
    return started;
  }

  private async execute(call: ToolCall): Promise<CallResult> {
    const { runId, key } = call;
    const folder = projectFolder(this.options.workspaceRoot, call.projectId);
    if ("error" in folder) return failure(folder.error);
    const projectId = call.projectId as string;

    if (key !== undefined) {
      const entry = await this.journal.read(runId, key);
      if (entry?.state === "done" && entry.result) return entry.result;
      // `running` sem a chamada viva neste processo (o `byKey` cobre as que vivem aqui): ficou de um box que reiniciou (`bootId`
      // diferente do deste), e o comando pode ter rodado sem deixar o resultado.
      if (entry?.state === "running") {
        const interrupted = failure(INTERRUPTED_MESSAGE);
        await this.journal.finish(runId, key, interrupted, entry.startedAt);
        return interrupted;
      }
    }

    const busy = await this.leases.acquire(projectId, runId);
    if (busy) return failure(busy);

    const session = await this.sessionOf(runId, projectId, folder.folder);
    const tool = session.tools.find((candidate) => candidate.name === call.name);
    if (!tool) return failure(`O box não tem a ferramenta "${call.name}".`);

    const controller = new AbortController();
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
        const spillDir = join(runSpill, this.bootId);
        const workspace = await createWorkspaceTools({ root: folder, env: this.options.env, spillDir, readOnlyRoots: [runSpill] });
        // O navegador da execucao: o processo so sobe na primeira chamada de uma tool `browser_*`.
        const browserTools = createBrowserTools(await this.browserDefinitions(), () => this.browserOf(runId, projectId, folder), createOutputSpill(spillDir));
        return { projectId, workspace, tools: [...workspace.tools, ...browserTools] };
      })();
      this.sessions.set(runId, session);
      session.catch(() => this.sessions.delete(runId));
    }
    return session;
  }

  /** O navegador da execucao (um por `runId`); o processo dele so sobe na primeira chamada. */
  private browserOf(runId: string, projectId: string, folder: string): BrowserProcess {
    let found = this.browsers.get(runId);
    if (!found) {
      found = { projectId, process: new BrowserProcess({ ...this.options.browser, folder, env: this.options.env ?? process.env }) };
      this.browsers.set(runId, found);
    }
    return found.process;
  }

  private async closeBrowser(runId: string): Promise<void> {
    const found = this.browsers.get(runId);
    this.browsers.delete(runId);
    await found?.process.close();
  }

  /** O pid do processo do navegador da execucao, quando ele esta no ar (so sobe na primeira chamada de uma tool `browser_*`). */
  browserPid(runId: string): number | undefined {
    return this.browsers.get(runId)?.process.pid;
  }

  /** Fecha o navegador de toda execucao cuja posse venceu ou passou a outra: a posse so e conferida quando alguem chama o box. */
  async sweepBrowsers(): Promise<void> {
    for (const [runId, { projectId }] of [...this.browsers]) {
      if (!(await this.leases.holds(projectId, runId))) await this.closeBrowser(runId);
    }
  }

  /** Confere as posses a cada `everyMs`, sem segurar o processo vivo. */
  startSweeper(everyMs: number): void {
    this.sweeper ??= setInterval(() => void this.sweepBrowsers().catch(() => undefined), everyMs);
    this.sweeper.unref();
  }

  /** O desligamento do box: nenhum navegador de execucao fica de pe. */
  async close(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = undefined;
    await Promise.allSettled([...this.browsers.keys()].map((runId) => this.closeBrowser(runId)));
  }

  /** `POST /v1/runs/self/cancel`: mata o que a execucao tem no ar (comandos e navegador) e larga a posse do projeto. */
  async cancelRun(runId: string, projectId: string | undefined): Promise<{ aborted: number; released: boolean }> {
    const calls = this.active.get(runId);
    const aborted = calls?.size ?? 0;
    for (const controller of calls ?? []) controller.abort();
    const session = await this.sessions.get(runId)?.catch(() => undefined);
    session?.workspace.killRunning();
    this.sessions.delete(runId);
    await this.closeBrowser(runId);
    return { aborted, released: await this.releasePosse(runId, projectId) };
  }

  /** `POST /v1/runs/self/release`: larga a posse (a execucao acabou) e fecha o navegador; nao mexe nos comandos no ar. */
  async releaseRun(runId: string, projectId: string | undefined): Promise<{ released: boolean }> {
    this.sessions.delete(runId);
    await this.closeBrowser(runId);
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
