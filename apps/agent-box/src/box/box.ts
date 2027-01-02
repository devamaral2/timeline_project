import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FilterProxy, startFilterProxy } from "@repo/runtime/filter-proxy";
import { createBrowserTools } from "../browser/browser-tools";
import { type BrowserOptions, BrowserProcess, type BrowserToolDefinition } from "../browser/playwright-mcp";
import { AgentDesktopProcess, type DesktopOptions, type DesktopToolDefinition } from "../desktop/agent-desktop";
import { createDesktopTools, offeredDesktopTools } from "../desktop/desktop-tools";
import type { BoxScreen } from "../screen/computer";
import { ScreenControl } from "../screen/control";
import { passwordFieldValues } from "../screen/password-fields";
import { createOutputSpill } from "../workspace/output";
import { createWorkspacePaths } from "../workspace/paths";
import { loadRepositoryInstructions, type RepositoryInstructions } from "../workspace/repository-instructions";
import { runEnvironment } from "../workspace/run-home";
import { killMarkedProcesses } from "../workspace/run-processes";
import type { BoxTool } from "../workspace/tool";
import { createWorkspaceTools, EGRESS_INSTRUCTION, SCREEN_INSTRUCTION, WORKSPACE_INSTRUCTION, type WorkspaceTools } from "../workspace/workspace-tools";
import { type CallResult, Journal } from "./journal";
import { Posses } from "./posses";
import { CANCELLED_WHILE_WAITING_MESSAGE, STALE_SCREEN_MESSAGE, screenToolKind } from "./screen-reading";
import { ensureState, fileKey, projectFolder, STATE_FOLDER, type StatePaths, statePathsAt } from "./state";
import { TypedSecrets } from "./typed-secrets";

/**
 * Como o box arruma os arquivos (ADR 0057). `projects`: o box de um usuario na nuvem, uma pasta por projeto em `WORKSPACE_ROOT`, as
 * ferramentas de arquivo presas a ela. `local`: o box no computador do dono, com acesso completo como num harness comum; o
 * diretorio de trabalho e `folder`, os caminhos absolutos valem na maquina inteira e uma execucao por vez tem a posse.
 */
export type BoxLayout = { kind: "projects" } | { kind: "local"; folder: string };

/** A chave da posse no modo `local`: uma pasta so, uma execucao por vez, qualquer que seja o projeto. */
const LOCAL_POSSE = "local";

/** A posse da tela e uma so: o computador tem uma tela. */
const SCREEN_POSSE = "screen";

/** Quantos processos e threads um comando do `bash` pode somar, no computador do dono, aos que o dono ja tem. */
export const LOCAL_PROCESS_BUDGET = 4096;

/** Quanto a tela espera a pagina fechada voltar antes de o controle ir para o agente. */
export const DEFAULT_CONTROL_GRACE_MS = 60_000;

/** A pasta em que o `agent-desktop` guarda as leituras da tela (as refs), dentro da pasta pessoal. */
const DESKTOP_STATE_FOLDER = ".agent-desktop";

/** O que o modelo recebe quando a chamada comecou e o resultado nao foi guardado (o box reiniciou, ou o diario falhou): o comando pode ter rodado. */
export const INTERRUPTED_MESSAGE = "A chamada começou, mas o box não guardou o resultado, que é desconhecido: confira o estado antes de repetir.";

export interface BoxOptions {
  /** `WORKSPACE_ROOT`: cada projeto tem uma pasta aqui, e o estado do box fica em `.box/`. */
  workspaceRoot: string;
  /** Depois de tanto tempo sem chamada a posse de uma execucao vence (`AGENT_BOX_IDLE_MS`). */
  idleMs: number;
  /** O teto global de execucoes com posse viva (`AGENT_BOX_MAX_RUNS`). */
  maxRuns: number;
  /** O ambiente de onde o `bash` herda (a lista de `safe-env.ts` ainda vale). Padrao: o do processo. */
  env?: Readonly<Record<string, string | undefined>>;
  /**
   * O teto de processos por comando no modo `local` (`ulimit -u` acima do que o dono ja tem). Padrao: `LOCAL_PROCESS_BUDGET`. No box
   * do conteiner nao se aplica: o `ulimit -u` conta por usuario no no inteiro, e o teto e o do conteiner.
   */
  processBudget?: number;
  /** O relogio; os testes o controlam para a posse vencer sem esperar 30 minutos. */
  now?: () => number;
  /** O nome desta vida do processo (o diario o usa para saber que um `running` ficou de um box anterior). Padrao: um UUID novo. */
  bootId?: string;
  /** O navegador do coder (as tools `browser_*`, ticket #417): o Chromium que o Playwright MCP usa. */
  browser?: BrowserOptions;
  /** O proxy de saida dos boxes (ADR 0084): o terminal o usa, e o filtro dos navegadores se encadeia nele. */
  egressProxy?: string;
  /**
   * A tela do computador (ADR 0065): com ela as tools `browser_*` dirigem o navegador visivel, o box oferece as `desktop_*`, e todas
   * so rodam com a posse da tela. Sem ela (modo `local`), cada execucao tem o proprio navegador sem janela e nao ha `desktop_*`.
   */
  screen?: BoxScreen;
  /** `AGENT_BOX_CONTROL_GRACE_MS`: a tolerancia de quem fecha a pagina sem devolver o controle. Padrao: 60 s. */
  controlGraceMs?: number;
  /** O programa das tools `desktop_*`; so os testes o trocam. */
  desktop?: DesktopOptions;
  /** Padrao: `{ kind: "projects" }`. */
  layout?: BoxLayout;
  /** Onde fica o estado do box (diario, posses, saidas longas). Padrao: `WORKSPACE_ROOT/.box`. */
  stateRoot?: string;
}

/** Onde uma chamada trabalha: a pasta, a chave da posse e a raiz que prende as ferramentas de arquivo. */
interface Workspace {
  folder: string;
  posse: string;
  /** A raiz das ferramentas de arquivo: a pasta do projeto, ou `/` no modo `local` (acesso completo). */
  root: string;
  /** A pasta das saidas do navegador: a do projeto na nuvem; no modo `local`, dentro do estado, fora dos arquivos do dono. */
  browserFolder: (runId: string) => string;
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
  /** A chave da posse de que a sessao depende. */
  posse: string;
  workspace: WorkspaceTools;
  /** As tools do workspace e as `browser_*` desta execucao. */
  tools: BoxTool[];
}

/** Um processo de uma execucao (o do navegador ou o da tela), que so sobe na primeira chamada, e o projeto de que a posse depende. */
interface RunProcess<P> {
  posse: string;
  process: P;
  /** Com a tela, a vida do Chromium (e da sessao grafica) a que o processo se prendeu: outra, e ele ficou com uma conexao velha. */
  generation?: number;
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
  private readonly posses: Posses;
  private readonly screenPosses: Posses;
  private readonly now: () => number;
  /** As chamadas com chave em andamento: uma repeticao espera a mesma promessa, em vez de rodar de novo. */
  private readonly byKey = new Map<string, Promise<CallResult>>();
  /** O que esta no ar de cada execucao, para o cancelamento. */
  private readonly active = new Map<string, Set<AbortController>>();
  private readonly sessions = new Map<string, Promise<Session>>();
  /** Um navegador por execucao com posse: morre no `release`, no `cancel`, quando a posse vence parada e no `close`. */
  private readonly browsers = new Map<string, RunProcess<BrowserProcess>>();
  private readonly desktops = new Map<string, RunProcess<AgentDesktopProcess>>();
  private definitions: Promise<ToolDefinition[]> | undefined;
  private browserCatalog: Promise<BrowserToolDefinition[]> | undefined;
  /** O filtro de saida dos navegadores das execucoes, quando quem criou o box nao trouxe o dele (`browser.proxyUrl`). */
  private guard: Promise<FilterProxy> | undefined;
  private desktopCatalog: Promise<DesktopToolDefinition[]> | undefined;
  private sweeper: NodeJS.Timeout | undefined;
  /** Quem controla a tela (a pessoa ou o agente); so no box com tela. */
  readonly control: ScreenControl | undefined;
  /** As chamadas paradas esperando a pessoa devolver a tela, por execucao. */
  private readonly waiting = new Map<string, Set<AbortController>>();
  /** Ate qual devolucao (`control.epoch`) a ultima leitura da tela de cada execucao vale. */
  private readonly seen = new Map<string, number>();
  /** O que a pessoa digitou em campos de senha: sai de toda resposta. */
  private readonly secrets = new TypedSecrets();
  readonly bootId: string;

  constructor(private readonly options: BoxOptions) {
    this.now = options.now ?? Date.now;
    this.bootId = options.bootId ?? randomUUID();
    this.state = statePathsAt(options.stateRoot ?? join(options.workspaceRoot, STATE_FOLDER));
    this.journal = new Journal(this.state.journal, this.bootId, this.now);
    this.posses = new Posses({
      folder: this.state.posses,
      idleMs: options.idleMs,
      maxRuns: options.maxRuns,
      now: this.now,
      hasCallsInFlight: (runId) => (this.active.get(runId)?.size ?? 0) > 0,
    });
    this.screenPosses = new Posses({
      folder: this.state.screen,
      idleMs: options.idleMs,
      maxRuns: 1,
      now: this.now,
      hasCallsInFlight: (runId) => (this.active.get(runId)?.size ?? 0) > 0,
      busy: (runId) => `A tela do computador está em uso pela execução ${runId}; tente de novo quando ela acabar.`,
    });
    if (options.screen) {
      this.control = new ScreenControl({
        graceMs: options.controlGraceMs ?? DEFAULT_CONTROL_GRACE_MS,
        // Com a pessoa no controle o agente nao pode ter nada preso a tela: um Playwright ligado a pagina responderia dialogos e
        // seletores de arquivo, e guardaria as refs de antes.
        onGrant: () => Promise.all(this.runsWithProcesses().map((runId) => this.closeProcesses(runId))).then(() => undefined),
        onHandback: async () => {
          await this.collectTypedSecrets();
          await this.forgetDesktopReadings();
        },
      });
    }
  }

  private async collectTypedSecrets(): Promise<void> {
    const { screen } = this.options;
    if (screen) this.secrets.add(await passwordFieldValues(screen.cdpEndpoint));
  }

  /** Apaga as leituras da tela que o `agent-desktop` guardou: as refs de antes de a pessoa mexer nao servem mais. */
  private async forgetDesktopReadings(): Promise<void> {
    const home = (this.options.env ?? process.env).HOME;
    if (!home) return;
    const folder = join(home, DESKTOP_STATE_FOLDER);
    const entries = await readdir(folder).catch(() => [] as string[]);
    await Promise.all(entries.map((entry) => rm(join(folder, entry), { recursive: true, force: true })));
  }

  /** A execucao tem uma chamada parada esperando a pessoa devolver a tela? */
  screenWaiting(runId: string): boolean {
    return (this.waiting.get(runId)?.size ?? 0) > 0;
  }

  /** O que o modelo le sobre as ferramentas (`initialize.instructions` do MCP). */
  get instructions(): string {
    const tools = this.options.screen ? SCREEN_INSTRUCTION : WORKSPACE_INSTRUCTION;
    return this.options.egressProxy ? `${tools}\n${EGRESS_INSTRUCTION}` : tools;
  }

  /** Como a tela esta, quando o box tem uma. */
  screenStatus(): "starting" | "ready" | undefined {
    return this.options.screen?.status();
  }

  /** Cria a raiz do workspace e as pastas do estado. */
  async init(): Promise<void> {
    await ensureState(this.state);
    if (this.options.screen) await mkdir(this.state.screen, { recursive: true, mode: 0o700 });
  }

  /** As ferramentas que o box oferece (o `tools/list`), as mesmas para toda execucao. */
  async toolDefinitions(): Promise<ToolDefinition[]> {
    this.definitions ??= (async () => {
      const catalog = await createWorkspaceTools({ root: this.state.spill, spillDir: join(this.state.spill, "catalog") });
      return catalog.tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
    })();
    const browser = (await this.browserDefinitions()).map(({ name, description, parameters }) => ({ name, description, parameters }));
    const desktop = await this.desktopDefinitions();
    return [...(await this.definitions), ...browser, ...desktop];
  }

  /**
   * As tools do Playwright MCP, listadas uma vez por um processo de passagem (o `tools/list` dele nao abre o Chromium). Se nao
   * der para listar, o box oferece so as tools do workspace, e tenta de novo na proxima execucao.
   */
  private browserDefinitions(): Promise<BrowserToolDefinition[]> {
    this.browserCatalog ??= (async () => {
      // Uma pasta de passagem fora do workspace (o processo precisa de um `cwd`, e nada dele fica no volume).
      const folder = await mkdtemp(join(tmpdir(), "agent-box-browser-catalog-"));
      const probe = new BrowserProcess({ ...this.options.browser, proxyUrl: await this.proxyUrl(), folder, env: this.options.env ?? process.env });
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

  /** As tools `desktop_*`, listadas uma vez, como as do navegador; so no box com tela. */
  private desktopDefinitions(): Promise<DesktopToolDefinition[]> {
    if (!this.options.screen) return Promise.resolve([]);
    this.desktopCatalog ??= (async () => {
      const folder = await mkdtemp(join(tmpdir(), "agent-box-desktop-catalog-"));
      const probe = new AgentDesktopProcess({ ...this.options.desktop, folder, session: this.options.screen?.env ?? {}, env: this.options.env ?? process.env });
      try {
        return offeredDesktopTools(await probe.listTools());
      } finally {
        await probe.close();
        await rm(folder, { recursive: true, force: true });
      }
    })().catch((error: unknown) => {
      this.desktopCatalog = undefined;
      console.warn(`[agent-box] sem as tools da tela: ${error instanceof Error ? error.message : String(error)}`);
      return [] as DesktopToolDefinition[];
    });
    return this.desktopCatalog;
  }

  /**
   * Executa uma chamada. A mesma chave em andamento devolve a promessa da primeira; uma chave que ja acabou devolve o resultado do
   * diario; uma chave que ficou `running` sem ninguem a executando devolve o erro de resultado desconhecido.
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

  /** O modo `local` (acesso completo na pasta do dono) ou o `projects` (uma pasta por projeto). */
  get layout(): BoxLayout {
    return this.options.layout ?? { kind: "projects" };
  }

  /** Onde a execucao trabalha, a partir do projeto do token (nunca de um argumento da ferramenta). */
  private workspaceOf(projectId: string | undefined): Workspace | { error: string } {
    const { layout } = this;
    if (layout.kind === "local") {
      return {
        folder: layout.folder,
        posse: LOCAL_POSSE,
        root: "/",
        browserFolder: (runId) => join(this.state.spill, fileKey(runId), "browser"),
      };
    }
    const found = projectFolder(this.options.workspaceRoot, projectId);
    if ("error" in found) return found;
    return { folder: found.folder, posse: projectId as string, root: found.folder, browserFolder: () => found.folder };
  }

  /** A chave da posse de uma execucao: o projeto, ou a unica do modo `local`. */
  private posseOf(projectId: string | undefined): string | undefined {
    return this.layout.kind === "local" ? LOCAL_POSSE : projectId;
  }

  private async execute(call: ToolCall): Promise<CallResult> {
    const { runId, key } = call;
    const workspace = this.workspaceOf(call.projectId);
    if ("error" in workspace) return failure(workspace.error);
    const posse = workspace.posse;
    // A devolucao em que a chamada chegou: se a pessoa usar a tela antes de ela rodar, o que ela ia fazer ficou velho.
    const arrival = this.control?.epoch;
    let restartedWhileWaiting = false;

    if (key !== undefined) {
      const entry = await this.journal.read(runId, key);
      if (entry?.state === "done" && entry.result) return entry.result;
      // `running` sem a chamada viva neste processo (o `byKey` cobre as que vivem aqui): ficou de um box que reiniciou, ou
      // deste, quando gravar o resultado falhou. Nos dois casos o comando pode ter rodado: nunca roda de novo.
      if (entry?.state === "running") {
        const interrupted = failure(INTERRUPTED_MESSAGE);
        await this.journal.finish(runId, key, interrupted, entry.startedAt);
        return interrupted;
      }
      // Ainda na fila quando o box reiniciou: nada rodou, mas a pessoa estava com a tela.
      restartedWhileWaiting = entry?.state === "waiting";
    }

    const busy = await this.posses.acquire(posse, runId);
    if (busy) return failure(busy);

    const session = await this.sessionOf(runId, workspace);
    const tool = session.tools.find((candidate) => candidate.name === call.name);
    if (!tool) return failure(`O box não tem a ferramenta "${call.name}".`);

    // A chamada em curso (mesmo a que ainda espera) segura as posses e pode ser cancelada.
    const controller = new AbortController();
    const calls = this.active.get(runId) ?? new Set<AbortController>();
    this.active.set(runId, calls);
    calls.add(controller);

    const control = tool.screen ? this.control : undefined;
    const startedAt = this.now();
    let entered = false;
    try {
      let waited = restartedWhileWaiting;
      if (control) {
        if (control.held) {
          waited = true;
          if (key !== undefined) await this.journal.wait(runId, key);
        }
        if (!(await this.awaitTurn(control, runId, controller))) {
          const cancelled = failure(CANCELLED_WHILE_WAITING_MESSAGE);
          if (key !== undefined) await this.journal.finish(runId, key, cancelled, startedAt);
          return cancelled;
        }
        entered = true;
      }

      if (tool.screen) {
        const taken = await this.enterScreen(runId);
        if (taken) {
          if (key !== undefined && waited) await this.journal.forget(runId, key);
          return failure(taken);
        }
      }

      const kind = screenToolKind(call.name, call.args);
      const seen = this.seen.get(runId);
      const stale = control !== undefined && kind === "action" && (restartedWhileWaiting || control.epoch !== arrival || (seen !== undefined && seen !== control.epoch));

      if (key !== undefined) await this.journal.start(runId, key);
      const ran = stale ? failure(STALE_SCREEN_MESSAGE) : await this.run(tool, call, controller.signal);
      // Depois de a pessoa ter usado a tela, um campo de senha que so apareceu agora (um dialogo fechado, a pagina de volta) tambem conta.
      if (tool.screen && (this.control?.epoch ?? 0) > 0) await this.collectTypedSecrets();
      // Toda ferramenta passa: o `read` e o `bash` alcancam os arquivos que o navegador grava.
      const result = { ...ran, content: this.secrets.mask(ran.content) };
      // Uma leitura renova a da execucao; uma acao que passou so marca que ela ja viu a tela.
      if (control && !stale && !result.isError && kind !== "passive") this.seen.set(runId, control.epoch);
      if (key !== undefined) await this.journal.finish(runId, key, result, startedAt);
      return result;
    } finally {
      if (entered) control?.leaveAgent();
      calls.delete(controller);
      if (calls.size === 0) this.active.delete(runId);
      await this.posses.renew(posse, runId);
      if (tool.screen) await this.screenPosses.renew(SCREEN_POSSE, runId);
    }
  }

  /** Espera a pessoa devolver a tela; `false` quando a execucao foi cancelada ou liberada na espera. */
  private async awaitTurn(control: ScreenControl, runId: string, controller: AbortController): Promise<boolean> {
    const queued = this.waiting.get(runId) ?? new Set<AbortController>();
    if (control.held) {
      this.waiting.set(runId, queued);
      queued.add(controller);
    }
    try {
      await control.enterAgent(controller.signal);
      return true;
    } catch {
      return false;
    } finally {
      queued.delete(controller);
      if (queued.size === 0) this.waiting.delete(runId);
    }
  }

  /**
   * O unico ponto por onde toda ferramenta da tela passa (ADR 0065): uma execucao por vez. Devolve o motivo de nao poder usar a tela,
   * ou `undefined`. Quem pega a tela fecha a conexao que outra execucao (vencida) ainda tinha com o navegador.
   */
  private async enterScreen(runId: string): Promise<string | undefined> {
    const busy = await this.screenPosses.acquire(SCREEN_POSSE, runId);
    if (busy) return busy;
    await Promise.all(this.runsWithProcesses().filter((other) => other !== runId).map((other) => this.closeProcesses(other)));
    return undefined;
  }

  private async run(tool: BoxTool, call: ToolCall, signal: AbortSignal): Promise<CallResult> {
    try {
      const result = await tool.execute(call.key ?? `${call.runId}:${randomUUID()}`, call.args ?? {}, signal);
      return { content: result.content };
    } catch (error) {
      return failure(error instanceof Error ? error.message : String(error));
    }
  }

  private sessionOf(runId: string, place: Workspace): Promise<Session> {
    const { folder, posse } = place;
    let session = this.sessions.get(runId);
    if (!session) {
      session = (async () => {
        await mkdir(folder, { recursive: true });
        const browserFolder = place.browserFolder(runId);
        await mkdir(browserFolder, { recursive: true });
        // Uma pasta de saidas longas por execucao e por vida do box: `bash-001.log` de antes de um restart nao e sobrescrito, e o
        // modelo ainda le o arquivo de que a transcricao fala (a pasta da execucao inteira e de leitura).
        const runSpill = join(this.state.spill, fileKey(runId));
        const spillDir = join(runSpill, this.bootId);
        const local = this.layout.kind === "local";
        const workspace = await createWorkspaceTools({
          root: place.root,
          ...(place.root === folder ? {} : { cwd: folder }),
          env: await runEnvironment(this.options.env ?? process.env, join(this.state.home, fileKey(runId)), { shared: local }),
          spillDir,
          readOnlyRoots: [runSpill],
          marker: this.markerOf(runId),
          ...(this.options.egressProxy ? { egressProxy: this.options.egressProxy } : {}),
          ...(local ? { processBudget: this.options.processBudget ?? LOCAL_PROCESS_BUDGET } : {}),
        });
        // O navegador da execucao: o processo so sobe na primeira chamada de uma tool `browser_*`.
        const browserTools = createBrowserTools(
          await this.browserDefinitions(),
          (signal) => this.browserOf(runId, posse, browserFolder, signal),
          createOutputSpill(spillDir),
          { screen: this.options.screen !== undefined },
        );
        const desktopTools = createDesktopTools(await this.desktopDefinitions(), (signal) => this.desktopOf(runId, posse, folder, signal), createOutputSpill(spillDir), folder);
        return { posse, workspace, tools: [...workspace.tools, ...browserTools, ...desktopTools] };
      })();
      this.sessions.set(runId, session);
      session.catch(() => this.sessions.delete(runId));
    }
    return session;
  }

  private async proxyUrl(): Promise<string> {
    if (this.options.browser?.proxyUrl) return this.options.browser.proxyUrl;
    this.guard ??= startFilterProxy(this.options.egressProxy ? { upstream: this.options.egressProxy } : {});
    return (await this.guard).url;
  }

  /** A marca dos comandos de uma execucao: a mesma depois de um reinicio do box, e diferente para outro box na mesma maquina. */
  private markerOf(runId: string): string {
    return `${fileKey(this.state.home).slice(0, 16)}.${fileKey(runId)}`;
  }

  /** O fim dos comandos de uma execucao: os em andamento, o que ficou no grupo deles e o que escapou dele com a marca. */
  private async endCommands(runId: string): Promise<void> {
    const session = await this.sessions.get(runId)?.catch(() => undefined);
    this.sessions.delete(runId);
    session?.workspace.killRunning();
    killMarkedProcesses(this.markerOf(runId));
  }

  /** O processo do navegador da execucao (um por `runId`); ele so sobe na primeira chamada. */
  private async browserOf(runId: string, posse: string, folder: string, signal: AbortSignal | undefined): Promise<BrowserProcess> {
    const { screen } = this.options;
    const generation = screen ? await screen.ready(signal) : undefined;
    const proxyUrl = await this.proxyUrl();
    // O navegador da tela caiu e voltou: a conexao da vida anterior nao serve.
    if (this.browsers.get(runId)?.generation !== generation) await this.closeOne(this.browsers, runId);
    let found = this.browsers.get(runId);
    if (!found) {
      const options = { ...this.options.browser, ...(screen ? { cdpEndpoint: screen.cdpEndpoint } : {}), proxyUrl, folder, env: this.options.env ?? process.env };
      found = { posse, generation, process: new BrowserProcess(options) };
      this.browsers.set(runId, found);
    }
    return found.process;
  }

  /** O processo da tela da execucao (um por `runId`), preso a sessao grafica de agora. */
  private async desktopOf(runId: string, posse: string, folder: string, signal: AbortSignal | undefined): Promise<AgentDesktopProcess> {
    const { screen } = this.options;
    if (!screen) throw new Error("Este computador não tem tela.");
    const generation = await screen.ready(signal);
    // A sessao grafica caiu e voltou: o processo da vida anterior nao serve.
    if (this.desktops.get(runId)?.generation !== generation) await this.closeOne(this.desktops, runId);
    let found = this.desktops.get(runId);
    if (!found) {
      found = { posse, generation, process: new AgentDesktopProcess({ ...this.options.desktop, folder, session: screen.env, env: this.options.env ?? process.env, marker: this.markerOf(runId) }) };
      this.desktops.set(runId, found);
    }
    return found.process;
  }

  private async closeOne(processes: Map<string, RunProcess<{ close(): Promise<void> }>>, runId: string): Promise<void> {
    const found = processes.get(runId);
    processes.delete(runId);
    await found?.process.close();
  }

  /** Fecha os processos de uma execucao: o do navegador e o da tela. */
  private async closeProcesses(runId: string): Promise<void> {
    await Promise.all([this.closeOne(this.browsers, runId), this.closeOne(this.desktops, runId)]);
  }

  private runsWithProcesses(): string[] {
    return [...new Set([...this.browsers.keys(), ...this.desktops.keys()])];
  }

  /** O pid do processo do navegador da execucao, quando ele esta no ar (so sobe na primeira chamada de uma tool `browser_*`). */
  browserPid(runId: string): number | undefined {
    return this.browsers.get(runId)?.process.pid;
  }

  /** O pid do processo da tela da execucao, quando ele esta no ar. */
  desktopPids(runId: string): number[] {
    return this.desktops.get(runId)?.process.pids ?? [];
  }

  /**
   * Acaba com o que uma execucao deixou quando a posse dela venceu ou passou a outra (a posse so e conferida quando alguem chama o
   * box): os processos (navegador e tela) sem a posse do workspace ou a da tela, e os comandos sem a do workspace. Com a tela, o
   * Chromium continua aberto.
   */
  async sweepRuns(): Promise<void> {
    for (const runId of this.runsWithProcesses()) {
      const posse = (this.browsers.get(runId) ?? this.desktops.get(runId))?.posse;
      if (posse === undefined) continue;
      const holds = (await this.posses.holds(posse, runId)) && (!this.options.screen || (await this.screenPosses.holds(SCREEN_POSSE, runId)));
      if (!holds) await this.closeProcesses(runId);
    }
    for (const [runId, pending] of [...this.sessions]) {
      const posse = (await pending.catch(() => undefined))?.posse;
      if (posse !== undefined && !(await this.posses.holds(posse, runId))) await this.endCommands(runId);
    }
  }

  /** Confere as posses a cada `everyMs`, sem segurar o processo vivo. */
  startSweeper(everyMs: number): void {
    this.sweeper ??= setInterval(() => void this.sweepRuns().catch(() => undefined), everyMs);
    this.sweeper.unref();
  }

  /** O desligamento do box: nenhum processo de navegador ou de tela de execucao fica de pe (o Chromium da tela e de quem cuida da tela). */
  async close(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = undefined;
    this.control?.close();
    for (const queued of this.waiting.values()) for (const controller of queued) controller.abort();
    await Promise.allSettled(this.runsWithProcesses().map((runId) => this.closeProcesses(runId)));
    await (await this.guard)?.close();
    this.guard = undefined;
  }

  /** `POST /v1/runs/self/cancel`: mata o que a execucao tem no ar (comandos, navegador e tela) e larga as posses do projeto e da tela. */
  async cancelRun(runId: string, projectId: string | undefined): Promise<{ aborted: number; released: boolean }> {
    const calls = this.active.get(runId);
    const aborted = calls?.size ?? 0;
    for (const controller of calls ?? []) controller.abort();
    await this.endCommands(runId);
    await this.closeProcesses(runId);
    await this.screenPosses.release(SCREEN_POSSE, runId);
    return { aborted, released: await this.releasePosse(runId, projectId) };
  }

  /**
   * `POST /v1/runs/self/release`: a execucao acabou. O que ela deixou rodando acaba junto (os comandos no ar e em segundo plano, o
   * navegador), e a posse fica livre. O worker que so desliga ou perde a execucao nao chama nada: os comandos seguem.
   */
  async releaseRun(runId: string, projectId: string | undefined): Promise<{ released: boolean }> {
    for (const controller of this.active.get(runId) ?? []) controller.abort();
    this.seen.delete(runId);
    await this.endCommands(runId);
    await this.closeProcesses(runId);
    await this.screenPosses.release(SCREEN_POSSE, runId);
    return { released: await this.releasePosse(runId, projectId) };
  }

  private async releasePosse(runId: string, projectId: string | undefined): Promise<boolean> {
    const posse = this.posseOf(projectId);
    return posse === undefined ? false : this.posses.release(posse, runId);
  }

  /**
   * `GET /v1/workspace/instructions`: o `AGENTS.md` (ou `CLAUDE.md`) do repositorio no workspace do projeto, na raiz dele ou na
   * subpasta em que foi clonado, se houver. `known`: os que a execucao ja tem. No modo `local` a pasta e a do dono, com os outros
   * projetos dele: so vale o arquivo da raiz.
   */
  async repositoryInstructions(projectId: string | undefined, known: readonly string[] = []): Promise<RepositoryInstructions | undefined> {
    const workspace = this.workspaceOf(projectId);
    if ("error" in workspace) return undefined;
    try {
      return await loadRepositoryInstructions(await createWorkspacePaths({ root: workspace.folder }), { clones: this.layout.kind === "projects", known });
    } catch {
      // O projeto ainda nao tem pasta (nenhuma chamada de ferramenta ate agora): nao ha instrucoes.
      return undefined;
    }
  }
}
