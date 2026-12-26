import { c, rowDecoder, sql, type SqliteDatabase } from "@repo/sqlite";
import type { AcceptOutcome, EnqueueOutcome, MachineOrderStore, NewTurnOrder, StopOutcome, StoredOrder } from "../../machines/ports/machine-order-store";

const KINDS = ["turn", "stop"] as const;
const STATES = ["pending", "accepted", "cancelled", "expired"] as const;

const row = rowDecoder({
  seq: c.integer,
  machineId: c.text,
  kind: c.oneOf(KINDS),
  turnId: c.text,
  sessionId: c.text,
  conversationId: c.text,
  modelId: c.text.nullable(),
  projectId: c.text.nullable(),
  message: c.text.nullable(),
  resume: c.boolean,
  requestHash: c.text.nullable(),
  state: c.oneOf(STATES),
  createdAt: c.timestamp,
});

const COLUMNS = sql`seq, machine_id AS "machineId", kind, turn_id AS "turnId", session_id AS "sessionId", conversation_id AS "conversationId",
  model_id AS "modelId", project_id AS "projectId", message, resume, request_hash AS "requestHash", state, created_at AS "createdAt"`;

export class SqliteMachineOrderStore implements MachineOrderStore {
  constructor(private readonly db: SqliteDatabase) {}

  async enqueueTurn(userId: string, order: NewTurnOrder, now: Date, purgeBefore: Date): Promise<EnqueueOutcome> {
    return this.db.transaction(async (tx) => {
      const [machine] = await tx.all(sql`SELECT 1 AS one FROM machines WHERE user_id = ${userId} AND id = ${order.machineId}`, rowDecoder({ one: c.integer }));
      if (!machine) return { found: false };
      await tx.execute(sql`DELETE FROM machine_orders WHERE created_at < ${purgeBefore}`);
      const [existing] = await tx.all(sql`SELECT ${COLUMNS} FROM machine_orders WHERE user_id = ${userId} AND kind = 'turn' AND turn_id = ${order.turnId}`, row);
      if (existing) return { found: true, created: false, order: existing };
      await tx.execute(sql`
        INSERT INTO machine_orders (user_id, machine_id, kind, turn_id, session_id, conversation_id, model_id, project_id, message, resume, request_hash, state, created_at)
        VALUES (${userId}, ${order.machineId}, 'turn', ${order.turnId}, ${order.sessionId}, ${order.conversationId}, ${order.modelId}, ${order.projectId},
          ${order.message}, ${order.resume ? 1 : 0}, ${order.requestHash}, 'pending', ${now})`);
      const [created] = await tx.all(sql`SELECT ${COLUMNS} FROM machine_orders WHERE user_id = ${userId} AND kind = 'turn' AND turn_id = ${order.turnId}`, row);
      return { found: true, created: true, order: created };
    });
  }

  async findTurn(userId: string, turnId: string): Promise<StoredOrder | null> {
    const [found] = await this.db.all(sql`SELECT ${COLUMNS} FROM machine_orders WHERE user_id = ${userId} AND kind = 'turn' AND turn_id = ${turnId}`, row);
    return found ?? null;
  }

  async latestTurnOf(userId: string, conversationId: string): Promise<StoredOrder | null> {
    const [found] = await this.db.all(
      sql`SELECT ${COLUMNS} FROM machine_orders WHERE user_id = ${userId} AND kind = 'turn' AND conversation_id = ${conversationId} ORDER BY seq DESC LIMIT 1`,
      row,
    );
    return found ?? null;
  }

  async pending(userId: string, machineId: string, validFrom: Date): Promise<StoredOrder[]> {
    const found = await this.db.all(
      sql`SELECT ${COLUMNS} FROM machine_orders
        WHERE user_id = ${userId} AND machine_id = ${machineId} AND state = 'pending' AND created_at >= ${validFrom} ORDER BY seq`,
      row,
    );
    return found;
  }

  async expire(userId: string, machineId: string, validFrom: Date, now: Date): Promise<StoredOrder[]> {
    return this.db.transaction(async (tx) => {
      const late = await tx.all(
        sql`SELECT ${COLUMNS} FROM machine_orders
          WHERE user_id = ${userId} AND machine_id = ${machineId} AND state = 'pending' AND created_at < ${validFrom} ORDER BY seq`,
        row,
      );
      if (late.length === 0) return [];
      await tx.execute(sql`
        UPDATE machine_orders SET state = 'expired', message = NULL, settled_at = ${now}
        WHERE user_id = ${userId} AND machine_id = ${machineId} AND state = 'pending' AND created_at < ${validFrom}`);
      return late.filter((entry) => entry.kind === "turn");
    });
  }

  async accept(userId: string, machineId: string, seq: number, validFrom: Date, now: Date): Promise<AcceptOutcome> {
    return this.db.transaction(async (tx) => {
      const [found] = await tx.all(sql`SELECT ${COLUMNS} FROM machine_orders WHERE user_id = ${userId} AND machine_id = ${machineId} AND seq = ${seq}`, row);
      if (!found) return { kind: "refused", reason: "unknown", changed: false };
      const order = found;
      if (order.state === "accepted") return { kind: "accepted" };
      if (order.state === "cancelled") return { kind: "refused", reason: "cancelled", order, changed: false };
      if (order.state === "expired") return { kind: "refused", reason: "expired", order, changed: false };
      if (order.createdAt < validFrom) {
        await tx.execute(sql`UPDATE machine_orders SET state = 'expired', message = NULL, settled_at = ${now} WHERE seq = ${seq} AND state = 'pending'`);
        return { kind: "refused", reason: "expired", order: { ...order, state: "expired", message: null }, changed: true };
      }
      await tx.execute(sql`UPDATE machine_orders SET state = 'accepted', message = NULL, settled_at = ${now} WHERE seq = ${seq} AND state = 'pending'`);
      return { kind: "accepted" };
    });
  }

  async stop(userId: string, turnId: string, now: Date): Promise<StopOutcome> {
    return this.db.transaction(async (tx) => {
      const [found] = await tx.all(sql`SELECT ${COLUMNS} FROM machine_orders WHERE user_id = ${userId} AND kind = 'turn' AND turn_id = ${turnId}`, row);
      if (!found) return { kind: "none" };
      const order = found;
      if (order.state === "pending") {
        await tx.execute(sql`UPDATE machine_orders SET state = 'cancelled', message = NULL, settled_at = ${now} WHERE seq = ${order.seq} AND state = 'pending'`);
        return { kind: "cancelled_before_start", order: { ...order, state: "cancelled", message: null } };
      }
      if (order.state !== "accepted") return { kind: "none" };
      await tx.execute(sql`
        INSERT INTO machine_orders (user_id, machine_id, kind, turn_id, session_id, conversation_id, resume, state, created_at)
        VALUES (${userId}, ${order.machineId}, 'stop', ${turnId}, ${order.sessionId}, ${order.conversationId}, ${order.resume ? 1 : 0}, 'pending', ${now})
        ON CONFLICT (user_id, kind, turn_id) DO NOTHING`);
      const [stop] = await tx.all(sql`SELECT ${COLUMNS} FROM machine_orders WHERE user_id = ${userId} AND kind = 'stop' AND turn_id = ${turnId}`, row);
      return { kind: "stop_queued", order: stop };
    });
  }
}

