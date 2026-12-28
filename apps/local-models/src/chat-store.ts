import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { readJson, Serial, writePrivate } from "./files";

export interface StoredTurn {
  id: string;
  text: string;
  answer: string;
  model: string;
  status: "open" | "completed" | "failed" | "cancelled" | "interrupted";
  startedAt: string;
  /** O servidor ja sabe como o turno acabou. */
  told: boolean;
}

interface StoredChat {
  turns: StoredTurn[];
}

const ID = /^[A-Za-z0-9-]{8,64}$/;

/** O historico das conversas, que so existe neste computador: o servidor manda a mensagem nova e mais nada (ADR 0093). */
export class ChatStore {
  private readonly writes = new Serial();

  constructor(private readonly folder: string) {}

  static validId(id: string): boolean {
    return ID.test(id);
  }

  async turns(sessionId: string): Promise<StoredTurn[] | null> {
    return (await readJson<StoredChat>(this.path(sessionId)))?.turns ?? null;
  }

  /** Acrescenta o turno ou troca o que tem o mesmo id. */
  save(sessionId: string, turn: StoredTurn): Promise<void> {
    return this.writes.run(async () => {
      const turns = (await this.turns(sessionId)) ?? [];
      const at = turns.findIndex((entry) => entry.id === turn.id);
      await writePrivate(this.path(sessionId), { turns: at < 0 ? [...turns, turn] : turns.map((entry, index) => (index === at ? turn : entry)) } satisfies StoredChat);
    });
  }

  /** Os turnos cujo fim o servidor ainda nao sabe: o programa parou no meio deles, ou estava sem rede. */
  async untold(): Promise<{ sessionId: string; turn: StoredTurn }[]> {
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    const found: { sessionId: string; turn: StoredTurn }[] = [];
    for (const name of await readdir(this.folder)) {
      const sessionId = name.endsWith(".json") ? name.slice(0, -5) : "";
      if (!ChatStore.validId(sessionId)) continue;
      for (const turn of (await this.turns(sessionId)) ?? []) if (!turn.told) found.push({ sessionId, turn });
    }
    return found;
  }

  private path(sessionId: string): string {
    if (!ChatStore.validId(sessionId)) throw new Error("invalid session id");
    return join(this.folder, `${sessionId}.json`);
  }
}
