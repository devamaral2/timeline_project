import { randomUUID } from "node:crypto";
import { c, rowDecoder, type SqliteDatabase, sql } from "@repo/sqlite";

export interface ComposioPendingRequest {
  id: string;
  userId: string;
  /** O pedido como a API o gravou (`ConnectionsRequest`, de `@repo/connections`). */
  request: unknown;
}

const pendingRow = rowDecoder({ id: c.text, userId: c.text, request: c.json() });
const responseRow = rowDecoder({ response: c.json() });

/**
 * A caixa de pedidos ao Composio (#476): a API pergunta e o worker responde, cada um no seu processo. Nenhuma chave legivel
 * aqui: a pessoa do pedido vem da sessao conferida, o worker abre a chave dela na hora de atender, e os dados de uma conta por
 * chave (`connectWithKey`) chegam ja cifrados pela API.
 */
export class SqliteComposioRequestRepository {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = randomUUID,
  ) {}

  /** Grava o pedido pendente e devolve o id com que a resposta e lida. */
  async create(userId: string, request: unknown): Promise<string> {
    const id = this.newId();
    await this.database.execute(sql`
      INSERT INTO composio_requests (id, user_id, request, status, created_at)
      VALUES (${id}, ${userId}, ${JSON.stringify(request)}, 'pending', ${this.now()})`);
    return id;
  }

  /** Reserva ate `limit` pedidos pendentes, os mais antigos primeiro: ninguem os pega de novo. */
  async claim(limit: number): Promise<ComposioPendingRequest[]> {
    if (limit <= 0) return [];
    // So leitura quando nao ha nada: o worker pergunta varias vezes por segundo, e a escrita segura o escritor unico.
    const pending = await this.database.get(sql`SELECT 1 AS "one" FROM composio_requests WHERE status = 'pending' LIMIT 1`);
    if (!pending) return [];
    const claimed = await this.database.execute(
      sql`UPDATE composio_requests SET status = 'running'
        WHERE id IN (SELECT id FROM composio_requests WHERE status = 'pending' ORDER BY created_at, id LIMIT ${limit})
        RETURNING id, user_id AS "userId", request`,
      pendingRow,
    );
    return claimed.rows;
  }

  /** A resposta do worker. Sem efeito se a API ja desistiu do pedido (e o apagou). */
  async respond(id: string, response: unknown): Promise<void> {
    await this.database.execute(sql`UPDATE composio_requests SET status = 'done', response = ${JSON.stringify(response)} WHERE id = ${id} AND status = 'running'`);
  }

  /** A resposta, se ja chegou. */
  async response(id: string): Promise<{ response: unknown } | undefined> {
    return this.database.get(sql`SELECT response FROM composio_requests WHERE id = ${id} AND status = 'done'`, responseRow);
  }

  async remove(id: string): Promise<void> {
    await this.database.execute(sql`DELETE FROM composio_requests WHERE id = ${id}`);
  }

  /** Apaga o que ficou para tras: a API que caiu antes de ler. */
  async removeOlderThan(before: Date): Promise<void> {
    await this.database.execute(sql`DELETE FROM composio_requests WHERE created_at < ${before}`);
  }
}
