import type { ModelEffort } from "@repo/contracts";
import { c, rowDecoder, sql, type SqliteDatabase } from "@repo/sqlite";
import type {
  ModelPreferenceChoice,
  ModelPreferenceRecord,
  ModelPreferenceStore,
  RouterModelPreference,
  RouterModelPreferenceStore,
} from "../../vault/ports/model-preference-store";

const row = rowDecoder({
  provider: c.text,
  model: c.text,
  effort: c.oneOf(["low", "medium", "high", "max"] as const),
  updatedAt: c.timestamp,
});

const SELECT = sql.raw(
  'default_provider AS "provider", default_model AS "model", default_effort AS "effort", updated_at AS "updatedAt"',
);

const routerRow = rowDecoder({ provider: c.text, model: c.text });

/** O padrao e o modelo do roteador da pessoa no `app.db`: uma linha por pessoa em cada tabela, trocada inteira. */
export class SqliteModelPreferenceStore implements ModelPreferenceStore, RouterModelPreferenceStore {
  constructor(private readonly db: SqliteDatabase) {}

  async get(userId: string): Promise<ModelPreferenceRecord | undefined> {
    return this.db.get(sql`SELECT ${SELECT} FROM model_preferences WHERE user_id = ${userId}`, row);
  }

  async set(userId: string, choice: ModelPreferenceChoice, now: Date = new Date()): Promise<ModelPreferenceRecord> {
    await this.db.execute(sql`
      INSERT INTO model_preferences (user_id, default_provider, default_model, default_effort, updated_at)
      VALUES (${userId}, ${choice.provider}, ${choice.model}, ${choice.effort}, ${now})
      ON CONFLICT (user_id) DO UPDATE SET
        default_provider = excluded.default_provider,
        default_model = excluded.default_model,
        default_effort = excluded.default_effort,
        updated_at = excluded.updated_at`);
    return { ...choice, effort: choice.effort as ModelEffort, updatedAt: now };
  }

  async setIfAbsent(userId: string, choice: ModelPreferenceChoice, now: Date = new Date()): Promise<ModelPreferenceRecord> {
    await this.db.execute(sql`
      INSERT INTO model_preferences (user_id, default_provider, default_model, default_effort, updated_at)
      VALUES (${userId}, ${choice.provider}, ${choice.model}, ${choice.effort}, ${now})
      ON CONFLICT (user_id) DO NOTHING`);
    return (await this.get(userId)) ?? { ...choice, updatedAt: now };
  }

  async clear(userId: string): Promise<void> {
    await this.db.execute(sql`DELETE FROM model_preferences WHERE user_id = ${userId}`);
  }

  async getRouter(userId: string): Promise<RouterModelPreference | undefined> {
    return this.db.get(sql`SELECT provider, model FROM router_model_preferences WHERE user_id = ${userId}`, routerRow);
  }

  async setRouter(userId: string, choice: RouterModelPreference, now: Date = new Date()): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO router_model_preferences (user_id, provider, model, updated_at)
      VALUES (${userId}, ${choice.provider}, ${choice.model}, ${now})
      ON CONFLICT (user_id) DO UPDATE SET provider = excluded.provider, model = excluded.model, updated_at = excluded.updated_at`);
  }

  async clearRouter(userId: string): Promise<void> {
    await this.db.execute(sql`DELETE FROM router_model_preferences WHERE user_id = ${userId}`);
  }
}
