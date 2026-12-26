import { c, rowDecoder, type SqliteDatabase, sql } from "@repo/sqlite";
import type { FreeUsageSettings } from "./free-usage";

const offerRow = rowDecoder({ model: c.text, request_limit: c.integer });

/**
 * A oferta do uso gratis (ADR 0071): o worker grava o modelo e o limite que leu do ambiente dele, a cada subida, e a API os le
 * daqui a cada pedido, sem variavel nenhuma. Uma linha so; sem linha, nao ha uso gratis.
 */
export class SqliteFreeOfferRepository {
  constructor(private readonly database: SqliteDatabase) {}

  /** `undefined`: a oferta esta desligada, e o valor antigo sai do banco. */
  async publish(settings: FreeUsageSettings | undefined, at: Date = new Date()): Promise<void> {
    if (!settings) {
      await this.database.execute(sql`DELETE FROM free_offer WHERE id = 1`);
      return;
    }
    await this.database.execute(sql`
      INSERT INTO free_offer (id, model, request_limit, published_at) VALUES (1, ${settings.model}, ${settings.limit}, ${at})
      ON CONFLICT (id) DO UPDATE SET model = excluded.model, request_limit = excluded.request_limit, published_at = excluded.published_at`);
  }

  /** `undefined` antes da primeira gravacao e com a oferta desligada: nao ha uso gratis. */
  async read(): Promise<FreeUsageSettings | undefined> {
    const row = await this.database.get(sql`SELECT model, request_limit FROM free_offer WHERE id = 1`, offerRow);
    return row ? { model: row.model, limit: row.request_limit } : undefined;
  }
}
