import { mkdir } from "node:fs/promises";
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
  state: "running" | "done";
  /** O processo do box que comecou a chamada: um `running` de outro processo e de um box que reiniciou, e nao acaba mais. */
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

  async start(runId: string, key: string): Promise<void> {
    const entry: JournalEntry = { key, state: "running", bootId: this.bootId, startedAt: this.now() };
    await writeJsonAtomic(await this.pathOf(runId, key, true), entry);
  }

  async finish(runId: string, key: string, result: CallResult, startedAt?: number): Promise<void> {
    const entry: JournalEntry = { key, state: "done", bootId: this.bootId, startedAt: startedAt ?? this.now(), finishedAt: this.now(), result };
    await writeJsonAtomic(await this.pathOf(runId, key, true), entry);
  }

  /** O `running` de um box que ja nao existe: o processo foi embora com a chamada no ar. */
  isOrphan(entry: JournalEntry): boolean {
    return entry.state === "running" && entry.bootId !== this.bootId;
  }
}
