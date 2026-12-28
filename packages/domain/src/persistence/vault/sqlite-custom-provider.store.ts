import { CUSTOM_PROVIDER_APIS, type CustomProviderModel } from "@repo/contracts/providers";
import { c, type Db, rowDecoder, sql } from "@repo/sqlite";
import { ulid } from "ulid";
import type { CustomProviderChange, CustomProviderRecord, CustomProviderStore } from "../../vault/ports/custom-provider-store";

const row = rowDecoder({
  id: c.text,
  name: c.text,
  baseUrl: c.text,
  api: c.oneOf(CUSTOM_PROVIDER_APIS),
  authHeader: c.boolean,
  models: c.json<CustomProviderModel[]>(),
});
const SELECT = sql.raw('SELECT id, name, base_url AS "baseUrl", api, auth_header AS "authHeader", models FROM custom_providers');

/** As APIs personalizadas no `app.db`. O endereco so e gravado na criacao; o banco recusa troca-lo. */
export class SqliteCustomProviderStore implements CustomProviderStore {
  constructor(
    private readonly db: Db,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  list(userId: string): Promise<CustomProviderRecord[]> {
    return this.db.all(sql`${SELECT} WHERE user_id = ${userId} ORDER BY created_at, id`, row);
  }

  get(userId: string, id: string): Promise<CustomProviderRecord | undefined> {
    return this.db.get(sql`${SELECT} WHERE user_id = ${userId} AND id = ${id}`, row);
  }

  create(userId: string, provider: CustomProviderRecord, max: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const saved = await tx.all(sql`SELECT id FROM custom_providers WHERE user_id = ${userId}`, rowDecoder({ id: c.text }));
      if (saved.length >= max) return false;
      const now = this.clock();
      await tx.execute(sql`
        INSERT INTO custom_providers (id, user_id, name, base_url, api, auth_header, models, created_at, updated_at)
        VALUES (${provider.id}, ${userId}, ${provider.name}, ${provider.baseUrl}, ${provider.api}, ${provider.authHeader ? 1 : 0},
          ${sql.json(provider.models)}, ${now}, ${now})`);
      return true;
    });
  }

  update(userId: string, id: string, { name, api, authHeader, models }: CustomProviderChange): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const now = this.clock();
      const changed = await tx.execute(sql`
        UPDATE custom_providers SET name = ${name}, api = ${api}, auth_header = ${authHeader ? 1 : 0}, models = ${sql.json(models)}, updated_at = ${now}
        WHERE user_id = ${userId} AND id = ${id}`);
      if (changed.rowCount === 0) return false;
      // A chave que o cadastro antigo nao deixou aceitar volta a fila: quem corrigiu o modelo nao a cola de novo. Vale a que
      // espera e, sem ela, a que estava em uso e foi recusada. O `id` novo faz a conferencia que ja estava a caminho, com o
      // cadastro antigo, nao gravar nada.
      await tx.execute(sql`
        UPDATE vault_keys SET id = ${ulid()}, slot = 'candidate', status = 'checking', attempts = 0, next_check_at = ${now}, checked_at = NULL
        WHERE id = (
          SELECT id FROM vault_keys WHERE user_id = ${userId} AND name = ${id} AND (slot = 'candidate' OR status = 'rejected')
          ORDER BY slot = 'candidate' DESC LIMIT 1
        )`);
      return true;
    });
  }

  remove(userId: string, id: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const removed = await tx.execute(sql`DELETE FROM custom_providers WHERE user_id = ${userId} AND id = ${id}`);
      if (removed.rowCount === 0) return false;
      await tx.execute(sql`DELETE FROM vault_keys WHERE user_id = ${userId} AND name = ${id}`);
      return true;
    });
  }
}
