import { createHash } from "node:crypto";
import type { RequestRoute } from "@repo/contracts";
import type { NewRequest } from "../../../../api-core/requests/request-store";
import { isChatKind, CHAT_REOPENABLE_AGENT_STATUSES, isFinalAgentStatus, startStatusOf } from "../../../../domain/agent-status";
import { enqueueJobInTransaction } from "../../../jobs/job-context";
import { taskTaskRelation } from "../../database/tables";
import { sqlList } from "../../database/schema/sets";
import { c, type Db, jsonMerge, NOW, rowDecoder, sql, type Tx } from "@repo/sqlite";
import { insertAgentTask, newOrderedId } from "../request-rows";
import { appendEntry } from "./request-entries";
import { idRow, inTransaction, kindRow } from "./request-sql";
import { chatRequestTitleOf, requestTitleOf } from "./request-titles";
import { turnMarks } from "./request-turns";

const acceptedRow = rowDecoder({ response: c.json<{ requestId?: unknown }>().nullable() });

/** A chave de idempotencia do reenvio da mesma mensagem (`idempotency_keys.scope`). */
export const REQUEST_IDEMPOTENCY_SCOPE = "request";

export async function startRequest(database: Db, input: NewRequest): Promise<{ requestId: string; turnId?: string; created: boolean }> {
  return inTransaction(database, undefined, async (tx) => {
    const chat = isChatKind(input.kind);
    // Uma conversa do usuario continua com a mensagem nova, desde que seja da mesma rota: a rota (assistente da agenda,
    // Hermes ou modelo) e fixada pelo primeiro turno. Qualquer outra `sessionId` (um pedido antigo, so de leitura, ou
    // uma conversa de outra rota) abre uma conversa nova, que herda o projeto dela.
    const continued = chat && input.sessionId
      ? await tx.get(sql`
        SELECT id FROM tasks
        WHERE id = ${input.sessionId} AND user_id = ${input.userId} AND kind = 'chat' AND deleted_at IS NULL
          AND COALESCE(data->>'mode', 'steps') = ${input.route}`, idRow)
      : undefined;
    const requestId = continued?.id ?? newOrderedId();
    // A protecao contra reenviar a mesma mensagem nao pode depender de um job, que e apagado: mora aqui.
    if (input.clientMessageId) {
      const hash = createHash("sha256").update(`${input.route}\n${input.text}`).digest("hex");
      const claimed = await tx.execute(sql`
        INSERT INTO idempotency_keys (user_id, scope, key, request_hash, response)
        VALUES (${input.userId}, ${REQUEST_IDEMPOTENCY_SCOPE}, ${input.clientMessageId}, ${hash}, ${sql.json({ requestId })})
        ON CONFLICT DO NOTHING
        RETURNING key`);
      if (claimed.rows.length === 0) {
        const existing = await tx.get(sql`
          SELECT response FROM idempotency_keys
          WHERE user_id = ${input.userId} AND scope = ${REQUEST_IDEMPOTENCY_SCOPE} AND key = ${input.clientMessageId}`, acceptedRow);
        const accepted = existing?.response?.requestId;
        if (typeof accepted !== "string") throw new Error("Idempotency key without an accepted request");
        return { requestId: accepted, ...(chat ? { turnId: input.clientMessageId } : {}), created: false };
      }
    }

    if (!chat) {
      await insertAgentTask(tx, {
        id: requestId,
        userId: input.userId,
        kind: "request",
        // O pedido que passa pelo agente de roteamento (e a edicao por alvo) nasce `preparing`: ainda nao tem destino.
        status: startStatusOf(input.route),
        name: requestTitleOf(input.text),
        data: {
          route: input.route,
          ...(input.context ? { context: input.context } : {}),
          ...(input.target ? { target: input.target } : {}),
          ...(input.forceFallback ? { forceFallback: true } : {}),
          ...(input.model ? { model: input.model } : {}),
          ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
        },
        project: {
          ...(input.projectId ? { projectId: input.projectId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          // So a tarefa tem projeto: o alvo que e artefato nao decide nada.
          ...(input.target?.entityType === "task" ? { targetTaskId: input.target.entityId } : {}),
        },
      });
      await appendEntry(tx, requestId, { kind: "message", role: "user", content: input.text });
      if (input.sessionId) {
        await tx.execute(taskTaskRelation.insert({ fromTaskId: input.sessionId, toTaskId: requestId, relation: "follow_up" }));
      }
      await enqueueJobInTransaction(tx, {
        kind: input.job, userId: input.userId, actorId: input.userId, taskId: requestId,
        payload: { requestId }, dedupeKey: requestId,
      });
      return { requestId, created: true };
    }

    // A conversa: a primeira mensagem a cria, as seguintes acrescentam um turno. O turno e a mensagem dele; a rota, o
    // job que o comeca, a tela e o `fallback:` ficam na entrada, porque cada turno tem os seus. O modelo e da conversa
    // inteira: o do primeiro turno vale.
    const turnId = input.clientMessageId ?? newOrderedId();
    if (!continued) {
      await insertAgentTask(tx, {
        id: requestId,
        userId: input.userId,
        kind: "chat",
        status: startStatusOf(input.route),
        name: chatRequestTitleOf(input.text),
        // `mode` e a rota da conversa, fixada aqui e nunca mais mudada (`route` anda com o turno: o despacho pode passar o
        // turno ao Hermes ou ao modelo sem a conversa deixar de ser a do assistente).
        data: { mode: input.route, route: input.route, ...(input.model ? { model: input.model } : {}) },
        project: {
          ...(input.projectId ? { projectId: input.projectId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        },
      });
    }
    await appendEntry(tx, requestId, {
      kind: "message", role: "user", content: input.text,
      data: {
        route: input.route, job: input.job,
        ...(input.context ? { context: input.context } : {}),
        ...(input.forceFallback ? { forceFallback: true } : {}),
      },
    }, turnId);
    if (continued) await startNextTurnIn(tx, requestId);
    else await enqueueTurn(tx, requestId, input.userId, turnId, input.job, turnId);
    return { requestId, turnId, created: true };
  });
}

/**
 * O job que comeca um turno. Numa conversa cada turno tem o seu (`dedupeKey` e o turno) e todos levam o id da conversa
 * como `concurrency_key`: dois jobs de turno da mesma conversa nunca rodam juntos, e conversas diferentes sim.
 */
export async function enqueueTurn(tx: Tx, requestId: string, userId: string, turnId: string, kind: string, dedupeKey: string): Promise<void> {
  await enqueueJobInTransaction(tx, {
    kind, userId, actorId: userId, taskId: requestId,
    payload: { requestId, turnId }, dedupeKey, concurrencyKey: requestId,
  });
}

export async function startNextTurn(database: Db, requestId: string): Promise<void> {
  await inTransaction(database, undefined, (tx) => startNextTurnIn(tx, requestId));
}

/**
 * A conversa parada com um turno esperando: volta a andar com o status inicial da rota do turno (sem situacao nem fim),
 * limpa o que o turno anterior deixou na tarefa e enfileira o job do turno. Nada acontece com a conversa que
 * tem um turno em andamento, ou nenhum esperando.
 */
export async function startNextTurnIn(tx: Tx, requestId: string): Promise<void> {
  const task = await tx.get(sql`
    SELECT kind, user_id AS "userId", status FROM tasks WHERE id = ${requestId} AND actor = 'agent' AND kind = 'chat'`, kindRow);
  if (!task || !isFinalAgentStatus(task.status)) return;
  const next = (await turnMarks(tx, requestId)).find((mark) => !mark.closed);
  if (!next?.job) return;
  const route = (next.route ?? "steps") as RequestRoute;
  const reopened = await tx.execute(sql`
    UPDATE tasks SET status = ${startStatusOf(route)}, situation = NULL, finished_at = NULL, updated_at = ${NOW},
      data = ${jsonMerge(sql.raw("data"), { route, dispatch: null, errorCode: null, failedSteps: null })}
    WHERE id = ${requestId} AND status IN (${sqlList(CHAT_REOPENABLE_AGENT_STATUSES)})
    RETURNING id`);
  if (reopened.rows.length === 0) return;
  await enqueueTurn(tx, requestId, task.userId, next.id, next.job, next.id);
}
