import { c, rowDecoder, sql } from "@repo/sqlite";
import type { WhatsAppAuthStore } from "../../../api-core/whatsapp/whatsapp-auth-store";
import type { Db } from "../shared/tx";

const valueRow = rowDecoder({ value: c.text });

/** A sessao pareada da Baileys em `whatsapp_auth`, no volume da API: sobrevive a reinicios e a deploys. */
export class SqliteWhatsAppAuthStore implements WhatsAppAuthStore {
  constructor(private readonly db: Db) {}

  async get(key: string): Promise<string | undefined> {
    return (await this.db.get(sql`SELECT value AS "value" FROM whatsapp_auth WHERE key = ${key}`, valueRow))?.value;
  }

  async write(entries: readonly { key: string; value: string | null }[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const { key, value } of entries) {
        if (value === null) await tx.execute(sql`DELETE FROM whatsapp_auth WHERE key = ${key}`);
        else
          await tx.execute(sql`
            INSERT INTO whatsapp_auth (key, value) VALUES (${key}, ${value})
            ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
      }
    });
  }

  async clear(): Promise<void> {
    await this.db.execute(sql`DELETE FROM whatsapp_auth`);
  }
}
