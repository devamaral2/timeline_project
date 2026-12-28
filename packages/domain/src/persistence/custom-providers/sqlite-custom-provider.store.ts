import type { CustomProviderModel } from "@repo/contracts";
import { c, rowDecoder, type SqliteDatabase, sql } from "@repo/sqlite";
import type { CustomProvider, CustomProviderStore } from "../../custom-providers/custom-provider-store";

const row = rowDecoder({ id: c.text, name: c.text, baseUrl: c.text, models: c.json<CustomProviderModel[]>() });

const byPerson = (userId: string) => sql`
  SELECT id, name, base_url AS "baseUrl", models FROM custom_providers WHERE user_id = ${userId} ORDER BY name COLLATE NOCASE`;

export class SqliteCustomProviderStore implements CustomProviderStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  list(userId: string): Promise<CustomProvider[]> {
    return this.db.all(byPerson(userId), row);
  }

  find(userId: string, id: string): Promise<CustomProvider | undefined> {
    return this.db.get(sql`SELECT id, name, base_url AS "baseUrl", models FROM custom_providers WHERE user_id = ${userId} AND id = ${id}`, row);
  }

  save(userId: string, decide: (current: readonly CustomProvider[]) => CustomProvider): Promise<CustomProvider> {
    return this.db.transaction(async (tx) => {
      const provider = decide(await tx.all(byPerson(userId), row));
      const now = this.clock();
      await tx.execute(sql`
        INSERT INTO custom_providers (id, user_id, name, base_url, models, created_at, updated_at)
        VALUES (${provider.id}, ${userId}, ${provider.name}, ${provider.baseUrl}, ${sql.json(provider.models)}, ${now}, ${now})
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, models = excluded.models, updated_at = excluded.updated_at`);
      return provider;
    });
  }

  remove(userId: string, id: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const removed = await tx.execute(sql`DELETE FROM custom_providers WHERE id = ${id} AND user_id = ${userId}`);
      if (removed.rowCount === 0) return false;
      await tx.execute(sql`DELETE FROM vault_keys WHERE user_id = ${userId} AND name = ${id}`);
      return true;
    });
  }
}
