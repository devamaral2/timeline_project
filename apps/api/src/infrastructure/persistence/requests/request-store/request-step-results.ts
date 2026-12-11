import type { TokenUsage } from "../../../../api-core/agent/gateways/structured-completion.gateway";
import type { RequestQueryResult } from "@repo/contracts";
import { finalizeConcurrencyKey, REQUEST_JOBS } from "../../../../api-core/requests/request-steps";
import type { LinkRecord, NewEntity, RequestEntityRecord, StepEvent, StepThought } from "../../../../api-core/requests/request-store";
import { enqueueJobInTransaction } from "../../../jobs/job-context";
import { taskArtifactRelation, taskTaskRelation } from "../../database/tables";
import { type Db, jsonMerge, NOW, sql, type Tx } from "@repo/sqlite";
import { before, IN_PROGRESS } from "../agent-status-sql";
import { appendEntry } from "./request-entries";
import { type Executor, inTransaction, ownerRow } from "./request-sql";

const TASK_RELATION = { create: "generates", update: "updates", delete: "deletes" } as const;
const ARTIFACT_RELATION = { create: "creates", update: "updates", delete: "deletes" } as const;

export async function markStepRunning(database: Db, stepId: string): Promise<void> {
  await database.execute(sql`
    UPDATE tasks SET status = 'running', updated_at = ${NOW},
      started_at = CASE WHEN status = 'queued' THEN ${NOW} ELSE started_at END
    WHERE id = ${stepId} AND kind = 'step' AND status IN ${IN_PROGRESS}`);
}

export async function recordThought(database: Db, stepId: string, thought: StepThought): Promise<void> {
  await appendEntry(database, stepId, {
    kind: "thought", content: thought.text, data: { at: thought.at, ...(thought.model ? { model: thought.model } : {}) },
  });
}

export async function recordStepEvent(database: Db, stepId: string, event: StepEvent): Promise<void> {
  const { type, ...rest } = event;
  await appendEntry(database, stepId, { kind: "trace", data: { stage: type, ...rest } });
}

export async function recordUsage(database: Db, stepId: string, usage: TokenUsage): Promise<void> {
  await appendEntry(database, stepId, { kind: "trace", data: {
    stage: "usage", input: usage.input, output: usage.output, ...(usage.costUsd ? { costUsd: usage.costUsd } : {}),
  } });
}

export async function recordStepAnswer(database: Db, stepId: string, text: string): Promise<void> {
  await appendEntry(database, stepId, { kind: "message", role: "agent", content: text });
}

export async function recordStepSuccess(database: Db, tx: unknown, input: {
  requestId: string;
  stepId: string;
  entities: readonly NewEntity[];
  timings: Record<string, number>;
}): Promise<void> {
  await inTransaction(database, tx, async (run) => {
    const userId = await closeStep(run, input.stepId, "completed", { timings: input.timings });
    // O passo foi cancelado enquanto o agente trabalhava: o erro desfaz as entidades do lote.
    if (!userId) throw new Error("Step is no longer open");
    await linkEntities(run, input);
    await enqueueFinalize(run, input.requestId, input.stepId, userId);
  });
}

/**
 * O que um lote gravou liga-se ao passo sem encerra-lo: o agente com ferramentas grava mais de um lote por passo, e cada
 * um traz as suas relacoes na propria transacao. Repetir uma entidade ja ligada nao faz nada.
 */
export async function recordStepEntities(database: Db, tx: unknown, input: {
  requestId: string;
  stepId: string;
  entities: readonly NewEntity[];
}): Promise<void> {
  await inTransaction(database, tx, async (run) => {
    // O passo foi cancelado enquanto o agente trabalhava: o lote que ele acabou de gravar e desfeito (o erro volta ao
    // `EntityBatchWriter`, que desfaz a transacao inteira), como no fim de `recordStepSuccess`.
    const open = await run.all(sql`SELECT 1 FROM tasks WHERE id = ${input.stepId} AND kind = 'step' AND status IN ${IN_PROGRESS}`);
    if (open.length === 0) throw new Error("Step is no longer open");
    await linkEntities(run, input);
  });
}

async function linkEntities(run: Tx, input: { requestId: string; stepId: string; entities: readonly NewEntity[] }): Promise<void> {
  for (const entity of input.entities) {
    if (entity.kind === "task") {
      // O passo e o pedido apontam para a tarefa: a tarefa mostra o pedido ("criado por", "atualizado
      // por") sem descer pelos passos, e cada pedido que o altera deixa a sua propria relacao.
      const relation = TASK_RELATION[entity.operation];
      await run.execute(sql`
        ${taskTaskRelation.insert([
          { fromTaskId: input.stepId, toTaskId: entity.id, relation },
          { fromTaskId: input.requestId, toTaskId: entity.id, relation },
        ])}
        ON CONFLICT (from_task_id, relation, to_task_id) DO NOTHING`);
    } else {
      await run.execute(sql`
        ${taskArtifactRelation.insert({ taskId: input.stepId, artifactId: entity.id, relation: ARTIFACT_RELATION[entity.operation] })}
        ON CONFLICT (task_id, artifact_id) DO NOTHING`);
    }
  }
}

export async function recordQueryResult(database: Db, input: {
  requestId: string;
  stepId: string;
  result: RequestQueryResult;
  timings: Record<string, number>;
}): Promise<void> {
  await inTransaction(database, undefined, async (tx) => {
    const userId = await closeStep(tx, input.stepId, "completed", { timings: input.timings });
    if (!userId) return;
    await appendEntry(tx, input.stepId, { kind: "result", data: { type: "query", ...input.result } });
    await enqueueFinalize(tx, input.requestId, input.stepId, userId);
  });
}

export async function failStep(database: Db, input: { requestId: string; stepId: string; errorCode: string; timings?: Record<string, number> }): Promise<void> {
  await inTransaction(database, undefined, async (tx) => {
    const userId = await closeStep(tx, input.stepId, "failed", { timings: input.timings, errorCode: input.errorCode });
    if (!userId) return;
    await enqueueFinalize(tx, input.requestId, input.stepId, userId);
  });
}

/** Encerra o passo se ele ainda esta aberto e devolve o dono; os tempos e o codigo de erro vao num trace. */
async function closeStep(
  tx: Tx,
  stepId: string,
  status: "completed" | "failed",
  detail: { timings?: Record<string, number>; errorCode?: string } = {},
): Promise<string | undefined> {
  const closed = await tx.execute(sql`
    UPDATE tasks SET status = ${status}, finished_at = ${NOW}, updated_at = ${NOW},
      data = ${jsonMerge(sql.raw("data"), detail.errorCode ? { errorCode: detail.errorCode } : {})}
    WHERE id = ${stepId} AND kind = 'step' AND status IN ${before(status)}
    RETURNING user_id AS "userId"`, ownerRow);
  const userId = closed.rows[0]?.userId;
  if (userId && (detail.timings || detail.errorCode)) {
    await appendEntry(tx, stepId, {
      kind: "trace",
      data: { ...(detail.timings ? { timings: detail.timings } : {}), ...(detail.errorCode ? { errorCode: detail.errorCode } : {}) },
    });
  }
  return userId;
}

async function enqueueFinalize(tx: Tx, requestId: string, stepId: string, userId: string): Promise<void> {
  await enqueueJobInTransaction(tx, {
    kind: REQUEST_JOBS.finalize, userId, actorId: userId, taskId: stepId,
    payload: { requestId, stepId }, dedupeKey: `finalize:${stepId}`,
    concurrencyKey: finalizeConcurrencyKey(requestId),
  });
}

export async function markFinalized(
  database: Db,
  tx: unknown | undefined,
  entity: Pick<RequestEntityRecord, "kind" | "id" | "stepId">,
  links: readonly LinkRecord[],
): Promise<void> {
  await appendEntry((tx as Executor | undefined) ?? database, entity.stepId, {
    kind: "result", data: { type: "finalized", entity: { kind: entity.kind, id: entity.id }, links },
  });
}
