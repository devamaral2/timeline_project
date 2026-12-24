import { MACHINE_PROGRAMS, MACHINE_PROGRAM_STATES, MACHINE_SYSTEMS, type MachineProgramReport } from "@repo/contracts";
import { c, rowDecoder, sql, type SqliteDatabase } from "@repo/sqlite";
import type { MachineStore, StoredMachine } from "../../machines/ports/machine-store";

const row = rowDecoder({
  id: c.text,
  name: c.text,
  system: c.oneOf(MACHINE_SYSTEMS),
  appVersion: c.text,
  programs: c.json<MachineProgramReport[]>(),
  lastSeenAt: c.timestamp,
});

/** O que o banco guarda e o que o contrato aceita: a lista so entra pelo relato conferido, e este filtro nao deixa o resto sair. */
const known = (programs: readonly MachineProgramReport[]): MachineProgramReport[] =>
  programs
    .filter((entry) => MACHINE_PROGRAMS.includes(entry.program) && MACHINE_PROGRAM_STATES.includes(entry.state))
    .map(({ program, state, version }) => ({ program, state, version }));

export class SqliteMachineStore implements MachineStore {
  constructor(private readonly db: SqliteDatabase) {}

  async list(userId: string): Promise<StoredMachine[]> {
    const rows = await this.db.all(
      sql`SELECT id, name, system, app_version AS "appVersion", programs, last_seen_at AS "lastSeenAt"
        FROM machines WHERE user_id = ${userId} ORDER BY last_seen_at DESC, id`,
      row,
    );
    return rows.map((machine) => ({ ...machine, programs: known(machine.programs) }));
  }

  async save(userId: string, machine: StoredMachine, max: number, now: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const programs = sql.json(known(machine.programs));
      const updated = await tx.execute(sql`
        UPDATE machines SET name = ${machine.name}, system = ${machine.system}, app_version = ${machine.appVersion},
          programs = ${programs}, last_seen_at = ${machine.lastSeenAt}
        WHERE user_id = ${userId} AND id = ${machine.id}`);
      if (updated.rowCount > 0) return true;
      const [{ total } = { total: 0 }] = await tx.all(sql`SELECT count(*) AS total FROM machines WHERE user_id = ${userId}`, rowDecoder({ total: c.integer }));
      if (total >= max) return false;
      await tx.execute(sql`
        INSERT INTO machines (user_id, id, name, system, app_version, programs, last_seen_at, created_at)
        VALUES (${userId}, ${machine.id}, ${machine.name}, ${machine.system}, ${machine.appVersion}, ${programs}, ${machine.lastSeenAt}, ${now})`);
      return true;
    });
  }

  async remove(userId: string, id: string): Promise<boolean> {
    return (await this.db.execute(sql`DELETE FROM machines WHERE user_id = ${userId} AND id = ${id}`)).rowCount > 0;
  }
}
