import { EXTERNAL_WRITE_STATUSES, type ExternalWriteCardDto } from "@repo/contracts";
import { c, type Db, rowDecoder, sql, type SqlExecutor, type SqlFragment } from "@repo/sqlite";
import { ulid } from "ulid";
import type {
  ClaimedExternalWrite,
  CreatedWriteRequest,
  ExternalWriteDecision,
  ExternalWriteGrant,
  ExternalWriteListFilter,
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
  pinned: c.text.nullable(),
});

const COLUMNS = sql.raw(
  'id, user_id AS "userId", run_id AS "runId", thread_id AS "threadId", tool_call_id AS "toolCallId", service, tool, operation, destination, ' +
    'allowable, args, digest, card, origin, status, detail, created_at AS "createdAt", expires_at AS "expiresAt", decided_at AS "decidedAt", finished_at AS "finishedAt", pinned',
);

async function select(db: SqlExecutor, where: SqlFragment): Promise<ExternalWriteRequest[]> {
  const rows = await db.all(sql`SELECT ${COLUMNS} FROM external_write_requests WHERE ${where} ORDER BY created_at, id`, row);
  return rows.map(({ destination, detail, decidedAt, finishedAt, pinned, ...found }) => ({
    ...found,
    destination: destination ?? undefined,
    detail: detail ?? undefined,
    decidedAt: decidedAt ?? undefined,
    finishedAt: finishedAt ?? undefined,
    pinned: pinned ?? undefined,
  }));
}

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, sorted(item)]));
};

/**
 * O que torna dois pedidos a mesma acao: o destino ja normalizado e os parametros, sem depender da ordem das chaves nem de
 * como o repositorio foi escrito (o GitHub nao distingue a caixa). O estado preso conta: outro commit e outra acao.
 */
function actionOf({ args, destination, pinned }: Pick<NewExternalWriteRequest, "args" | "destination" | "pinned">): string {
  const parsed = JSON.parse(args) as Record<string, unknown>;
  const { owner, repo, ...rest } = parsed;
  const inDestination = typeof owner === "string" && typeof repo === "string" && `${owner}/${repo}`.toLowerCase() === destination?.target;
  return JSON.stringify(sorted([destination ?? null, inDestination ? rest : parsed, pinned ? (JSON.parse(pinned) as unknown) : null]));
}

/** Os pedidos de aprovacao no `app.db`. Cada mudanca de situacao e um `UPDATE` condicional, dentro de uma transacao. */
export class SqliteWriteRequestStore implements ExternalWriteRequestStore {
  constructor(private readonly db: Db) {}

  create(request: NewExternalWriteRequest, { withinRun = false }: { withinRun?: boolean } = {}): Promise<CreatedWriteRequest> {
    return this.db.transaction(async (tx) => {
      const [called] = await select(tx, sql`user_id = ${request.userId} AND run_id = ${request.runId} AND tool_call_id = ${request.toolCallId}`);
      if (called) return called;
      // Uma acao identica ainda em aberto na conversa nao ganha um segundo cartao: aprovar os dois a executaria duas vezes. Sem
      // conversa, a thread e a rotina da tarefa agendada, e o pedido de uma ocorrencia nao e o de outra: so vale o da execucao.
      const scope = withinRun ? sql`run_id = ${request.runId}` : sql`thread_id = ${request.threadId}`;
      const open = await select(tx, sql`user_id = ${request.userId} AND ${scope} AND service = ${request.service}
        AND tool = ${request.tool} AND (status IN ('approved', 'executing') OR (status = 'pending' AND expires_at > ${request.createdAt}))`);
      const action = actionOf(request);
      const same = open.find((found) => actionOf(found) === action);
      if (same) {
        if (same.status !== "pending" || same.runId === request.runId) return same;
        // O cartao passa ao turno de agora: e ele que fica aguardando a pessoa e que sera continuado.
        const origin = request.origin === "tool" ? "tool" : same.origin;
        await tx.execute(sql`
          UPDATE external_write_requests SET run_id = ${request.runId}, tool_call_id = ${request.toolCallId}, origin = ${origin}
          WHERE id = ${same.id}`);
        return { ...same, runId: request.runId, toolCallId: request.toolCallId, origin, movedFrom: same.runId };
      }
      const id = ulid();
      await tx.execute(sql`
        INSERT INTO external_write_requests (id, user_id, run_id, thread_id, tool_call_id, service, tool, operation, destination,
          allowable, args, digest, card, origin, status, created_at, expires_at, pinned)
        VALUES (${id}, ${request.userId}, ${request.runId}, ${request.threadId}, ${request.toolCallId}, ${request.service}, ${request.tool},
          ${request.operation}, ${request.destination ? sql.json(request.destination) : null}, ${request.allowable ? 1 : 0}, ${request.args},
          ${request.digest}, ${sql.json(request.card)}, ${request.origin}, 'pending', ${request.createdAt}, ${request.expiresAt}, ${request.pinned ?? null})`);
      const [created] = await select(tx, sql`id = ${id}`);
      return created as ExternalWriteRequest;
    });
  }

  async find(userId: string, id: string): Promise<ExternalWriteRequest | undefined> {
    const [request] = await select(this.db, sql`id = ${id} AND user_id = ${userId}`);
    return request;
  }

  list(userId: string, filter: ExternalWriteListFilter): Promise<ExternalWriteRequest[]> {
    const where = "runId" in filter ? sql`run_id = ${filter.runId}` : "threadId" in filter ? sql`thread_id = ${filter.threadId}` : sql`status = 'pending'`;
    return select(this.db, sql`user_id = ${userId} AND ${where}`);
  }

  decide({ userId, id, decision, now, grant }: { userId: string; id: string; decision: ExternalWriteDecision; now: Date; grant?: ExternalWriteGrant }) {
    return this.db.transaction(async (tx) => {
      const status = decision === "approve" ? "approved" : "rejected";
      // O prazo vale na propria decisao, ainda que a rodada do worker nao tenha passado.
      await tx.execute(sql`
        UPDATE external_write_requests SET status = 'expired', finished_at = ${now}
        WHERE id = ${id} AND user_id = ${userId} AND status = 'pending' AND expires_at <= ${now}`);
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

  listOpen(): Promise<ExternalWriteRequest[]> {
    return select(this.db, sql`status IN ('pending', 'approved')`);
  }

  async expirePending(now: Date): Promise<void> {
    const late = sql`status = 'pending' AND expires_at <= ${now}`;
    if ((await select(this.db, late)).length === 0) return;
    await this.db.transaction((tx) => tx.execute(sql`UPDATE external_write_requests SET status = 'expired', finished_at = ${now} WHERE ${late}`));
  }

  async invalidate({ id, detail, now }: { id: string; detail: string; now: Date }): Promise<void> {
    await this.db.transaction((tx) => tx.execute(sql`
      UPDATE external_write_requests SET status = 'expired', detail = ${detail}, finished_at = ${now}
      WHERE id = ${id} AND status IN ('pending', 'approved')`));
  }

  listToContinue(): Promise<ExternalWriteRequest[]> {
    return select(this.db, sql`continued_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM external_write_requests sibling
      WHERE sibling.user_id = external_write_requests.user_id AND sibling.run_id = external_write_requests.run_id
        AND sibling.status IN ('pending', 'approved', 'executing'))`);
  }

  async markContinued({ userId, runId, now }: { userId: string; runId: string; now: Date }): Promise<void> {
    await this.db.transaction((tx) => tx.execute(sql`
      UPDATE external_write_requests SET continued_at = ${now} WHERE user_id = ${userId} AND run_id = ${runId} AND continued_at IS NULL`));
  }

  async claimApproved({ now, leaseUntil, limit, ids }: { now: Date; leaseUntil: Date; limit: number; ids?: readonly string[] }): Promise<ClaimedExternalWrite[]> {
    // O worker pergunta o tempo todo: sem nada aprovado, nem abre a transacao de escrita.
    if (ids?.length === 0 || (await select(this.db, sql`status = 'approved'`)).length === 0) return [];
    return this.db.transaction(async (tx) => {
      const due = (await select(tx, sql`status = 'approved'`)).filter((request) => !ids || ids.includes(request.id));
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
