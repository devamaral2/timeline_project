import { c, rowDecoder, sql } from "@repo/sqlite";
import type { BridgeLedger } from "../../../api-core/whatsapp/whatsapp-bridge";
import type { Db } from "../shared/tx";

const alertRow = rowDecoder({ alertOpen: c.boolean });

/** A vez de manter a conexao e o aviso da queda em curso, na linha unica `whatsapp_bridge`. */
export class SqliteBridgeLedger implements BridgeLedger {
  constructor(private readonly db: Db) {}

  async claim(holder: string, now: Date, ttlMs: number): Promise<boolean> {
    const expires = new Date(now.getTime() + ttlMs);
    // Uma escrita so: o escritor unico do SQLite faz dois processos nunca ganharem a mesma vez.
    const result = await this.db.execute(sql`
      UPDATE whatsapp_bridge SET lease_holder = ${holder}, lease_expires_at = ${expires}
      WHERE id = 1 AND (lease_holder IS NULL OR lease_holder = ${holder} OR lease_expires_at <= ${now})`);
    return result.rowCount > 0;
  }

  async release(holder: string): Promise<void> {
    await this.db.execute(sql`UPDATE whatsapp_bridge SET lease_holder = NULL, lease_expires_at = NULL WHERE id = 1 AND lease_holder = ${holder}`);
  }

  async isAlertOpen(): Promise<boolean> {
    const row = await this.db.get(sql`SELECT alert_open AS "alertOpen" FROM whatsapp_bridge WHERE id = 1`, alertRow);
    return row?.alertOpen ?? false;
  }

  async setAlertOpen(open: boolean): Promise<void> {
    await this.db.execute(sql`UPDATE whatsapp_bridge SET alert_open = ${open} WHERE id = 1`);
  }
}
