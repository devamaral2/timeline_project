import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { ToolContent } from "../workspace/tool";
import { fileKey, readJson, writeJsonAtomic } from "./state";

/** O resultado de uma chamada como o MCP o devolve: o conteudo e, numa falha, `isError`. E o que o diario guarda. */
export interface CallResult {
  content: ToolContent[];
  isError?: boolean;
}

export interface JournalEntry {
  key: string;
  /** `waiting`: a chamada ainda espera a pessoa devolver a tela e nada dela rodou. */
  state: "waiting" | "running" | "done";
  /** A vida do processo do box que gravou a entrada (um UUID por subida): diz, ao ler o arquivo, de que box ele e. */
  bootId: string;
  startedAt: number;
  finishedAt?: number;
  result?: CallResult;
}

/**
 * O diario por chamada (ADR 0050): um arquivo por `idempotency-key` (`<runId>:<toolCallId>`), no volume do workspace, fora da pasta
 * de qualquer projeto. `running` ao comecar, `done` com o resultado ao acabar. Quem repete uma chamada (a retomada de uma execucao)
 * recebe o resultado guardado, em vez de rodar de novo o que ja rodou.
 */
export class Journal {
  constructor(
    private readonly folder: string,
    private readonly bootId: string,
    private readonly now: () => number,
  ) {}

  private async pathOf(runId: string, key: string, create = false): Promise<string> {
    const dir = join(this.folder, fileKey(runId));
    if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
    return join(dir, `${fileKey(key)}.json`);
  }

  async read(runId: string, key: string): Promise<JournalEntry | undefined> {
    return readJson<JournalEntry>(await this.pathOf(runId, key));
  }

  async wait(runId: string, key: string): Promise<void> {
    const entry: JournalEntry = { key, state: "waiting", bootId: this.bootId, startedAt: this.now() };
    await writeJsonAtomic(await this.pathOf(runId, key, true), entry);
  }

  /** A chamada saiu sem resultado que valha guardar (a tela e de outra execucao): a repeticao dela e uma chamada nova. */
  async forget(runId: string, key: string): Promise<void> {
    await rm(await this.pathOf(runId, key), { force: true });
  }

  async start(runId: string, key: string): Promise<void> {
    const entry: JournalEntry = { key, state: "running", bootId: this.bootId, startedAt: this.now() };
    await writeJsonAtomic(await this.pathOf(runId, key, true), entry);
  }

  async finish(runId: string, key: string, result: CallResult, startedAt?: number): Promise<void> {
    const entry: JournalEntry = { key, state: "done", bootId: this.bootId, startedAt: startedAt ?? this.now(), finishedAt: this.now(), result };
    await writeJsonAtomic(await this.pathOf(runId, key, true), entry);
  }
}
