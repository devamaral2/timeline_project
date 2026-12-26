import { EXTERNAL_WRITE_STATUSES, type ExternalWriteCardDto } from "@repo/contracts";
import { c, type Db, rowDecoder, sql, type SqlExecutor, type SqlFragment } from "@repo/sqlite";
import { ulid } from "ulid";
import type {
  ClaimedExternalWrite,
  ExternalWriteDecision,
  ExternalWriteGrant,
  ExternalWriteRequest,
  ExternalWriteRequestStore,
  ExternalWriteSettlement,
  ExternalWriteTarget,
  NewExternalWriteRequest,
} from "../../external-writes/ports/write-request-store";
import { upsertPermission } from "./sqlite-write-permission.store";

const row = rowDecoder({
  id: c.text,
  userId: c.text,
  runId: c.text,
  threadId: c.text,
  toolCallId: c.text,
  service: c.text,
  tool: c.text,
  operation: c.text,
  destination: c.json<ExternalWriteTarget>().nullable(),
  allowable: c.boolean,
  args: c.text,
  digest: c.text,
  card: c.json<ExternalWriteCardDto>(),
  origin: c.oneOf(["model", "tool"]),
  status: c.oneOf(EXTERNAL_WRITE_STATUSES),
  detail: c.text.nullable(),
  createdAt: c.timestamp,
  expiresAt: c.timestamp,
  decidedAt: c.timestamp.nullable(),
  finishedAt: c.timestamp.nullable(),
});

const COLUMNS = sql.raw(
  'id, user_id AS "userId", run_id AS "runId", thread_id AS "threadId", tool_call_id AS "toolCallId", service, tool, operation, destination, ' +
    'allowable, args, digest, card, origin, status, detail, created_at AS "createdAt", expires_at AS "expiresAt", decided_at AS "decidedAt", finished_at AS "finishedAt"',
);

async function select(db: SqlExecutor, where: SqlFragment): Promise<ExternalWriteRequest[]> {
  const rows = await db.all(sql`SELECT ${COLUMNS} FROM external_write_requests WHERE ${where} ORDER BY created_at, id`, row);
  return rows.map(({ destination, detail, decidedAt, finishedAt, ...found }) => ({
    ...found,
    destination: destination ?? undefined,
    detail: detail ?? undefined,
    decidedAt: decidedAt ?? undefined,
    finishedAt: finishedAt ?? undefined,
  }));
}

/** Os pedidos de aprovacao no `app.db`. Cada mudanca de situacao e um `UPDATE` condicional, dentro de uma transacao. */
export class SqliteWriteRequestStore implements ExternalWriteRequestStore {
  constructor(private readonly db: Db) {}

  create(request: NewExternalWriteRequest): Promise<ExternalWriteRequest> {
    return this.db.transaction(async (tx) => {
      const same = sql`user_id = ${request.userId} AND run_id = ${request.runId}
        AND (tool_call_id = ${request.toolCallId} OR (digest = ${request.digest} AND status = 'pending'))`;
      const [existing] = await select(tx, same);
      if (existing) return existing;
      const id = ulid();
      await tx.execute(sql`
        INSERT INTO external_write_requests (id, user_id, run_id, thread_id, tool_call_id, service, tool, operation, destination,
          allowable, args, digest, card, origin, status, created_at, expires_at)
        VALUES (${id}, ${request.userId}, ${request.runId}, ${request.threadId}, ${request.toolCallId}, ${request.service}, ${request.tool},
          ${request.operation}, ${request.destination ? sql.json(request.destination) : null}, ${request.allowable ? 1 : 0}, ${request.args},
          ${request.digest}, ${sql.json(request.card)}, ${request.origin}, 'pending', ${request.createdAt}, ${request.expiresAt})`);
      const [created] = await select(tx, sql`id = ${id}`);
      return created as ExternalWriteRequest;
    });
  }

  list(userId: string, filter: { runId: string } | { threadId: string }): Promise<ExternalWriteRequest[]> {
    const where = "runId" in filter ? sql`run_id = ${filter.runId}` : sql`thread_id = ${filter.threadId}`;
    return select(this.db, sql`user_id = ${userId} AND ${where}`);
  }

  async find(userId: string, id: string): Promise<ExternalWriteRequest | undefined> {
    return (await select(this.db, sql`id = ${id} AND user_id = ${userId}`))[0];
  }

  decide({ userId, id, decision, now, grant }: { userId: string; id: string; decision: ExternalWriteDecision; now: Date; grant?: ExternalWriteGrant }) {
    return this.db.transaction(async (tx) => {
      const status = decision === "approve" ? "approved" : "rejected";
      const granting = decision === "approve" ? grant : undefined;
      const updated = await tx.execute(sql`
        UPDATE external_write_requests SET status = ${status}, decided_at = ${now}, finished_at = ${decision === "reject" ? now : null}
        WHERE id = ${id} AND user_id = ${userId} AND status = 'pending'${sql.raw(granting ? " AND allowable = 1 AND destination IS NOT NULL" : "")}`);
      const [request] = await select(tx, sql`id = ${id} AND user_id = ${userId}`);
      if (!request) return undefined;
      const changed = updated.rowCount > 0;
      // Na mesma transacao: sem a permissao, a aprovacao tambem nao fica. O que se libera sai do pedido, nunca de quem decide.
      if (changed && granting && request.destination) {
        const { service, operation, destination } = request;
        await upsertPermission(tx, { userId, service, operation, target: destination.target, publicDestination: granting.publicDestination, createdBy: userId, now });
      }
      return { request, changed };
    });
  }

  async claimApproved({ now, leaseUntil, limit }: { now: Date; leaseUntil: Date; limit: number }): Promise<ClaimedExternalWrite[]> {
    // O worker pergunta o tempo todo: sem nada aprovado, nem abre a transacao de escrita.
    if ((await select(this.db, sql`status = 'approved'`)).length === 0) return [];
    return this.db.transaction(async (tx) => {
      const due = await select(tx, sql`status = 'approved'`);
      const claimed: ClaimedExternalWrite[] = [];
      for (const request of due.slice(0, limit)) {
        const claim = ulid(now.getTime());
        const updated = await tx.execute(sql`
          UPDATE external_write_requests SET status = 'executing', claim = ${claim}, lease_until = ${leaseUntil}
          WHERE id = ${request.id} AND status = 'approved'`);
        if (updated.rowCount > 0) claimed.push({ ...request, status: "executing", claim });
      }
      return claimed;
    });
  }

  settle({ id, claim, status, detail, now }: { id: string; claim: string; status: ExternalWriteSettlement; detail: string | undefined; now: Date }): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      // O `unknown` de quem passou do prazo ainda recebe o desfecho verdadeiro, se ele chegar: nada disso repete a chamada.
      const updated = await tx.execute(sql`
        UPDATE external_write_requests SET status = ${status}, detail = ${detail ?? null}, finished_at = ${now}, lease_until = NULL
        WHERE id = ${id} AND claim = ${claim} AND status IN ('executing', 'unknown')`);
      return updated.rowCount > 0;
    });
  }

  async abandonExpired(now: Date): Promise<number> {
    const late = sql`status = 'executing' AND lease_until <= ${now}`;
    if ((await select(this.db, late)).length === 0) return 0;
    return this.db.transaction(async (tx) => {
      const updated = await tx.execute(sql`
        UPDATE external_write_requests SET status = 'unknown', finished_at = ${now}, lease_until = NULL
        WHERE ${late}`);
      return updated.rowCount;
    });
  }
}
