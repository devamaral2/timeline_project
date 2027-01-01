import { randomUUID } from "node:crypto";
import { c, rowDecoder, type SqliteDatabase, sql } from "@repo/sqlite";

/** Um pedido que o computador ainda nao pegou. */
export interface WaitingGeneration {
  id: string;
  modelId: string;
}

export interface GenerationOutput {
  seq: number;
  status?: number | undefined;
  text: string;
  done?: boolean | undefined;
  failure?: string | undefined;
}

export interface GenerationProgress {
  state: "pending" | "running" | "done" | "failed";
  status: number | null;
  failure: string | null;
  /** O ultimo sinal do computador; `null` enquanto ele nao pegou o pedido. */
  seenAt: Date | null;
  chunks: { seq: number; text: string }[];
}

/** Sem sinal do worker por este tempo, ninguem mais espera a resposta: ele caiu, e a nova tentativa faz outro pedido. */
export const GENERATION_READER_LOST_MS = 15_000;

const waitingRow = rowDecoder({ id: c.text, modelId: c.text });
const jobRow = rowDecoder({ modelId: c.text, request: c.json() });
const progressRow = rowDecoder({ state: c.text, status: c.integer.nullable(), failure: c.text.nullable(), seenAt: c.timestamp.nullable() });
const chunkRow = rowDecoder({ seq: c.integer, text: c.text });

/**
 * As geracoes pedidas a um modelo do computador da pessoa (ADR 0107): o worker cria e le, e a API, em nome do app Candeia, entrega e
 * grava o que volta. Toda escrita do lado do computador confere a pessoa e o computador da linha, e se o worker ainda a espera.
 */
export class SqliteMachineGenerationRepository {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = randomUUID,
  ) {}

  /** O ultimo sinal do worker tem de ser deste instante para ca. */
  private readerSince(): Date {
    return new Date(this.now().getTime() - GENERATION_READER_LOST_MS);
  }

  async create(input: { userId: string; machineId: string; modelId: string; request: unknown }): Promise<string> {
    const id = this.newId();
    const now = this.now();
    await this.database.execute(sql`
      INSERT INTO machine_generations (id, user_id, machine_id, model_id, request, created_at, read_at)
      VALUES (${id}, ${input.userId}, ${input.machineId}, ${input.modelId}, ${JSON.stringify(input.request)}, ${now}, ${now})`);
    return id;
  }

  /** As que o computador ainda nao pegou, da mais antiga a mais nova. So leitura: o long poll pergunta varias vezes por segundo. */
  async waiting(userId: string, machineId: string): Promise<WaitingGeneration[]> {
    return this.database.all(
      sql`SELECT id, model_id AS "modelId" FROM machine_generations
        WHERE user_id = ${userId} AND machine_id = ${machineId} AND state = 'pending' AND read_at >= ${this.readerSince()} ORDER BY created_at, id`,
      waitingRow,
    );
  }

  /** O pedido inteiro, uma vez so; `undefined` quando ja foi pego, nao existe, e de outro computador ou ninguem mais espera. */
  async claim(userId: string, machineId: string, id: string): Promise<{ modelId: string; request: unknown } | undefined> {
    const claimed = await this.database.execute(
      sql`UPDATE machine_generations SET state = 'running', seen_at = ${this.now()}
        WHERE id = ${id} AND user_id = ${userId} AND machine_id = ${machineId} AND state = 'pending' AND read_at >= ${this.readerSince()}
        RETURNING model_id AS "modelId", request`,
      jobRow,
    );
    return claimed.rows[0];
  }

  /** Um pedaco do que o modelo escreveu. `false` quando ninguem mais espera por ele: o worker apagou a linha, caiu, ou ela ja acabou. */
  async append(userId: string, machineId: string, id: string, output: GenerationOutput): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const state = output.failure !== undefined ? "failed" : output.done ? "done" : "running";
      const kept = await tx.execute(
        sql`UPDATE machine_generations
          SET state = ${state}, seen_at = ${this.now()}, status = COALESCE(status, ${output.status ?? null}), failure = ${output.failure ?? null}
          WHERE id = ${id} AND user_id = ${userId} AND machine_id = ${machineId} AND state = 'running' AND read_at >= ${this.readerSince()}`,
      );
      if (kept.rowCount === 0) return false;
      if (output.text !== "") {
        await tx.execute(
          sql`INSERT INTO machine_generation_chunks (generation_id, seq, text) VALUES (${id}, ${output.seq}, ${output.text}) ON CONFLICT DO NOTHING`,
        );
      }
      return true;
    });
  }

  /** O andamento, com os pedacos depois de `afterSeq`; `undefined` quando a linha saiu. */
  async progress(id: string, afterSeq: number): Promise<GenerationProgress | undefined> {
    // A linha antes dos pedacos: um `done` lido aqui ja tem todos eles gravados.
    const row = await this.database.get(
      sql`SELECT state, status, failure, seen_at AS "seenAt" FROM machine_generations WHERE id = ${id}`,
      progressRow,
    );
    if (!row) return undefined;
    const chunks = await this.database.all(
      sql`SELECT seq, text FROM machine_generation_chunks WHERE generation_id = ${id} AND seq > ${afterSeq} ORDER BY seq`,
      chunkRow,
    );
    return { ...row, state: row.state as GenerationProgress["state"], chunks };
  }

  /** O worker segue esperando: sem isto de tempos em tempos, o computador para de gerar. */
  async reading(id: string): Promise<void> {
    await this.database.execute(sql`UPDATE machine_generations SET read_at = ${this.now()} WHERE id = ${id}`);
  }

  async remove(id: string): Promise<void> {
    await this.database.execute(sql`DELETE FROM machine_generations WHERE id = ${id}`);
  }

  /** Apaga o que um worker que caiu deixou: a linha guarda a conversa inteira. */
  async removeAbandoned(): Promise<void> {
    await this.database.execute(sql`DELETE FROM machine_generations WHERE read_at < ${this.readerSince()}`);
  }
}
