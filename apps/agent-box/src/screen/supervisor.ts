import { type ChildProcess, spawn } from "node:child_process";

/** Um processo da sessao grafica. Cada um sobe sozinho de novo quando cai. */
export interface SupervisedProcess {
  name: string;
  command: string;
  args: string[];
  /** O ambiente inteiro do processo: nada e herdado alem disto. */
  env: Record<string, string>;
  /** Os processos que precisam estar no ar antes deste; quando um deles cai, este reinicia junto. */
  needs?: string[];
  /** A sessao fica pronta sem ele (quem mostra a tela nao segura quem a usa). */
  optional?: boolean;
  /** Antes de cada partida: apagar travas e soquetes de uma vida anterior. */
  prepare?: () => Promise<void>;
  /** Repetida ate dar `true`: o processo ja atende. Sem ela, ele conta como pronto ao subir. */
  ready?: () => Promise<boolean>;
  /** Como pedir a saida com calma (o Chromium so grava os cookies se for fechado por CDP). Padrao: SIGTERM. */
  quit?: () => Promise<void>;
}

export interface SupervisorOptions {
  /** A espera antes de subir de novo quem caiu; dobra a cada queda seguida, ate `maxDelayMs`. */
  minDelayMs?: number;
  maxDelayMs?: number;
  /** Quem ficou de pe este tanto volta a espera minima na proxima queda. */
  stableMs?: number;
  /** Quanto a prova de `ready` pode demorar antes de o processo ser morto e tentado de novo. */
  readyTimeoutMs?: number;
  /** Quanto um processo tem para sair depois de pedido, antes do SIGKILL. */
  quitTimeoutMs?: number;
  log?: (message: string) => void;
}

interface State {
  definition: SupervisedProcess;
  child?: ChildProcess;
  up: boolean;
  /** Quantas vezes ficou pronto: quem guarda uma conexao com ele sabe que ela ficou velha quando isto muda. */
  generation: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const POLL_MS = 50;

const exited = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null;

/** Sinal ao grupo do processo (ele e o lider): o Chromium deixa filhos que precisam morrer com ele. */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // O grupo ja saiu.
  }
}

/**
 * A supervisao da sessao grafica (ADR 0065): o processo que cai volta sozinho, e so ele e quem depende dele. Nada disso toca o box: um
 * comando do `bash` em andamento e o diario das chamadas seguem como estao.
 */
export class Supervisor {
  private readonly states: State[];
  private loops: Promise<void>[] = [];
  private stopping = false;
  private readonly options: Required<SupervisorOptions>;

  constructor(processes: readonly SupervisedProcess[], options: SupervisorOptions = {}) {
    this.states = processes.map((definition) => ({ definition, up: false, generation: 0 }));
    this.options = {
      minDelayMs: 200,
      maxDelayMs: 5000,
      stableMs: 30_000,
      readyTimeoutMs: 30_000,
      quitTimeoutMs: 5000,
      log: (message) => console.warn(`[agent-box] ${message}`),
      ...options,
    };
  }

  start(): void {
    if (this.loops.length === 0) this.loops = this.states.map((state) => this.keep(state));
  }

  /** Todos no ar e prontos, fora os opcionais. */
  up(): boolean {
    return this.states.every((state) => state.up || state.definition.optional === true);
  }

  generation(name: string): number {
    return this.states.find((state) => state.definition.name === name)?.generation ?? 0;
  }

  /** Espera a sessao inteira ficar pronta; rejeita quando o sinal aborta. */
  async ready(signal: AbortSignal): Promise<void> {
    while (!this.up()) {
      signal.throwIfAborted();
      await sleep(POLL_MS);
    }
  }

  /** Encerra tudo, do ultimo para o primeiro (o navegador sai antes do servidor grafico), e nao sobe mais ninguem. */
  async stop(): Promise<void> {
    this.stopping = true;
    for (const state of [...this.states].reverse()) await this.quit(state);
    await Promise.all(this.loops);
  }

  private needsUp(state: State): boolean {
    return (state.definition.needs ?? []).every((name) => this.states.find((other) => other.definition.name === name)?.up === true);
  }

  private async quit(state: State): Promise<void> {
    const child = state.child;
    // Sem pid o processo nem chegou a subir (comando que falta), e nunca vai emitir `exit`.
    if (!child || child.pid === undefined || exited(child)) return;
    const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    const { quit } = state.definition;
    const timedOut = sleep(this.options.quitTimeoutMs).then(() => true);
    const asked = (async () => {
      if (quit) await quit();
      else signalGroup(child, "SIGTERM");
      await gone;
      return false;
    })().catch(() => true);
    if (await Promise.race([asked, timedOut])) signalGroup(child, "SIGKILL");
    if (!exited(child)) await gone;
  }

  /** A vida de um processo: subir quando os de que precisa estao no ar, esperar a queda, limpar e tentar de novo. */
  private async keep(state: State): Promise<void> {
    const { definition } = state;
    let delay = this.options.minDelayMs;
    while (!this.stopping) {
      if (!this.needsUp(state)) {
        await sleep(POLL_MS);
        continue;
      }
      const startedAt = Date.now();
      await this.run(state).catch((error: unknown) => this.options.log(`${definition.name}: ${error instanceof Error ? error.message : String(error)}`));
      state.up = false;
      if (state.child) signalGroup(state.child, "SIGKILL");
      state.child = undefined;
      if (this.stopping) return;
      this.options.log(`${definition.name} saiu; subindo de novo`);
      // Quem dependia dele perdeu o chao: sai (com calma, para gravar o que der) e sobe de novo depois.
      await Promise.all(this.states.filter((other) => other.definition.needs?.includes(definition.name)).map((other) => this.quit(other)));
      if (Date.now() - startedAt >= this.options.stableMs) delay = this.options.minDelayMs;
      await sleep(delay);
      delay = Math.min(delay * 2, this.options.maxDelayMs);
    }
  }

  /** Sobe o processo, espera ficar pronto e so volta quando ele sai. */
  private async run(state: State): Promise<void> {
    const { definition } = state;
    await definition.prepare?.();
    if (this.stopping) return;
    const child = spawn(definition.command, definition.args, { env: definition.env, stdio: "ignore", detached: true });
    state.child = child;
    const gone = new Promise<void>((resolve, reject) => {
      child.once("exit", () => resolve());
      child.once("error", reject);
    });
    // Um erro de partida chega por `gone`; sem este `catch` ele ficaria sem dono enquanto a prova roda.
    gone.catch(() => undefined);
    const limit = Date.now() + this.options.readyTimeoutMs;
    while (definition.ready && !exited(child) && child.pid !== undefined) {
      if (await definition.ready().catch(() => false)) break;
      if (Date.now() > limit) {
        this.options.log(`${definition.name} nao ficou pronto no prazo`);
        signalGroup(child, "SIGKILL");
        return gone;
      }
      await sleep(POLL_MS);
    }
    if (child.pid !== undefined && !exited(child)) {
      state.generation += 1;
      state.up = true;
    }
    await gone;
  }
}
