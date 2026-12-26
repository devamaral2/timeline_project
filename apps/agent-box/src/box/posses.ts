import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "./state";

interface PosseFile {
  projectId: string;
  runId: string;
  /** Quando a execucao chamou o box pela ultima vez (ms). A posse vence `idleMs` depois disso. */
  renewedAt: number;
}

export interface PosseOptions {
  folder: string;
  /** Depois de tanto tempo sem chamada a posse vence (`AGENT_BOX_IDLE_MS`). */
  idleMs: number;
  /** Quantas execucoes com posse viva o box atende ao mesmo tempo (`AGENT_BOX_MAX_RUNS`). */
  maxRuns: number;
  now: () => number;
  /** A execucao tem uma chamada no ar neste box? Uma posse assim nunca vence parada: o `bash` de uma hora nao perde o workspace. */
  hasCallsInFlight: (runId: string) => boolean;
  /** O motivo que outra execucao recebe. Padrao: o do workspace do projeto. */
  busy?: (holderRunId: string) => string;
}

/**
 * A posse do workspace (ADR 0050): uma execucao por projeto. O `runId` do token pega a posse na primeira chamada, ela renova a
 * cada chamada e vence depois de `idleMs` parado, ou quando a execucao a libera ou e cancelada. O estado fica em arquivos, e
 * sobrevive a um restart do box. Todas as mudancas passam por uma fila: duas execucoes na mesma hora nao pegam a mesma posse.
 */
export class Posses {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: PosseOptions) {}

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private pathOf(projectId: string): string {
    return join(this.options.folder, `${encodeURIComponent(projectId)}.json`);
  }

  private alive(posse: PosseFile): boolean {
    return this.options.now() - posse.renewedAt < this.options.idleMs || this.options.hasCallsInFlight(posse.runId);
  }

  private async all(): Promise<PosseFile[]> {
    const names = await readdir(this.options.folder).catch(() => [] as string[]);
    const found = await Promise.all(names.filter((name) => name.endsWith(".json")).map((name) => readJson<PosseFile>(join(this.options.folder, name))));
    return found.filter((posse): posse is PosseFile => posse !== undefined);
  }

  /** Pega ou renova a posse do projeto para a execucao. Devolve o motivo de nao ter conseguido, ou `undefined`. */
  acquire(projectId: string, runId: string): Promise<string | undefined> {
    return this.serialize(async () => {
      const current = await readJson<PosseFile>(this.pathOf(projectId));
      const held = current && this.alive(current) ? current : undefined;
      if (held && held.runId !== runId) {
        return this.options.busy?.(held.runId) ?? `O workspace deste projeto está ocupado pela execução ${held.runId}; tente de novo quando ela acabar.`;
      }
      if (!held) {
        // Posse nova: conta as vivas dos outros projetos contra o teto global.
        const others = (await this.all()).filter((posse) => posse.projectId !== projectId && this.alive(posse));
        if (others.length >= this.options.maxRuns) {
          return `O box está com o limite de ${this.options.maxRuns} execuções com workspace; tente de novo quando alguma acabar.`;
        }
      }
      await writeJsonAtomic(this.pathOf(projectId), { projectId, runId, renewedAt: this.options.now() } satisfies PosseFile);
      return undefined;
    });
  }

  /** Renova a posse que a execucao ja tem (ao fim de uma chamada). Nunca cria uma: depois de `release` ou `cancel` nao volta. */
  renew(projectId: string, runId: string): Promise<void> {
    return this.serialize(async () => {
      const current = await readJson<PosseFile>(this.pathOf(projectId));
      if (current?.runId === runId) await writeJsonAtomic(this.pathOf(projectId), { ...current, renewedAt: this.options.now() });
    });
  }

  /** A execucao ainda tem a posse do projeto (nao venceu, nao foi liberada nem passou a outra execucao)? Nao renova nada. */
  holds(projectId: string, runId: string): Promise<boolean> {
    return this.serialize(async () => {
      const current = await readJson<PosseFile>(this.pathOf(projectId));
      return current !== undefined && current.runId === runId && this.alive(current);
    });
  }

  /** Larga a posse, se for desta execucao. */
  release(projectId: string, runId: string): Promise<boolean> {
    return this.serialize(async () => {
      const current = await readJson<PosseFile>(this.pathOf(projectId));
      if (current?.runId !== runId) return false;
      await rm(this.pathOf(projectId), { force: true });
      return true;
    });
  }
}
