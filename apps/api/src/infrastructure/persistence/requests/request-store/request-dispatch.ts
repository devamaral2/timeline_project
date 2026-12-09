import type { AgentProfileName, ModelSelection } from "@repo/contracts";
import { stepLabel } from "../../../../api-core/requests/request-config";
import { profileOf, REQUEST_JOBS } from "../../../../api-core/requests/request-steps";
import type { DispatchRecord, NewStep, TurnRef } from "../../../../api-core/requests/request-store";
import { agentStatusesBefore, OPEN_AGENT_STATUSES } from "../../../../domain/agent-status";
import type { AgentTaskStatus } from "../../../../domain/sets";
import { enqueueJobInTransaction, holdsCurrentJob } from "../../../jobs/job-context";
import { RetryableJobError } from "../../../jobs/jobs.service";
import { taskTaskRelation } from "../../database/tables";
import { sqlList } from "../../database/schema/sets";
import { type Db, jsonMerge, NOW, sql, type Tx } from "@repo/sqlite";
import { before } from "../agent-status-sql";
import { insertAgentTask } from "../request-rows";
import { appendEntry } from "./request-entries";
import { inTransaction, ownerRow } from "./request-sql";
import { enqueueTurn } from "./request-start";
import { currentTurnId, isTurnOf } from "./request-turns";

export async function markStarting(database: Db, { id: requestId, turnId }: TurnRef): Promise<void> {
  await inTransaction(database, undefined, async (tx) => {
    if (!(await isTurnOf(tx, requestId, turnId))) return;
    await tx.execute(sql`
      UPDATE tasks SET status = 'starting', updated_at = ${NOW}
      WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${before("starting")}`);
  });
}

export async function markRunning(database: Db, { id: requestId, turnId }: TurnRef): Promise<void> {
  await inTransaction(database, undefined, async (tx) => {
    if (!(await isTurnOf(tx, requestId, turnId))) return;
    await tx.execute(sql`
      UPDATE tasks SET status = 'running', updated_at = ${NOW}
      WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${before("running")}`);
  });
}

/**
 * `null` apaga a marca de `data` (`jsonMerge`). Marcar e a licenca para agir: so quem ainda detem o job a grava, na mesma
 * transacao em que isso e conferido. Um worker que ficou parado alem da posse recebe o erro e nao age junto com o que o
 * substituiu (ADR 0036).
 */
export async function setMayHaveActed(database: Db, requestId: string, mayHaveActed: boolean): Promise<void> {
  await inTransaction(database, undefined, async (tx) => {
    if (mayHaveActed && !(await holdsCurrentJob(tx))) throw new RetryableJobError("A posse do job venceu antes de agir");
    await tx.execute(sql`
      UPDATE tasks SET data = ${jsonMerge(sql.raw("data"), { mayHaveActed: mayHaveActed ? true : null })}, updated_at = ${NOW}
      WHERE id = ${requestId} AND kind = 'cron_run'`);
  });
}

/** `open` e a transacao de quem desdobra o pedido junto com outra gravacao; sem ela, abre a sua. */
export async function beginSteps(
  database: Db, { id: requestId, turnId }: TurnRef, steps: readonly NewStep[], dispatch?: DispatchRecord, open?: Tx,
): Promise<void> {
  await inTransaction(database, open, async (tx) => {
    // Qualquer pedido aberto se desdobra: o status so vira `running` (o que ja roda segue rodando).
    const userId = await lockRequest(tx, requestId, OPEN_AGENT_STATUSES);
    if (!userId || !(await isTurnOf(tx, requestId, turnId))) return;
    const turn = await currentTurnId(tx, requestId);
    await insertSteps(tx, requestId, userId, steps, turn);
    // O perfil do ultimo passo de perfil fica no pedido (`stepAgent`, nunca `agent`: este e o perfil da tarefa agendada, que o
    // despachante le como ordem) assim que o passo nasce: a gaveta de execucao so mostra o que roda.
    const agent = steps.flatMap((step) => profileOf(step.agent) ?? []).at(-1);
    await recordDispatch(tx, requestId, { status: "running", route: "steps", stepAgent: agent ?? null }, dispatch, steps.length, turn);
  });
}

export async function handToHermes(database: Db, { id: requestId, turnId }: TurnRef, dispatch: DispatchRecord): Promise<void> {
  await inTransaction(database, undefined, async (tx) => {
    const userId = await lockRequest(tx, requestId, agentStatusesBefore("queued"));
    if (!userId || !(await isTurnOf(tx, requestId, turnId))) return;
    const turn = await currentTurnId(tx, requestId);
    // `queued`: quem o passa a `starting` e a `running` e o job do Hermes, como num pedido que nasce na rota dele.
    await recordDispatch(tx, requestId, { status: "queued", route: "hermes" }, dispatch, 0, turn);
    await enqueueHandOff(tx, requestId, userId, turn, "hermes", REQUEST_JOBS.hermes);
  });
}

export async function handToModel(database: Db, { id: requestId, turnId }: TurnRef, dispatch: DispatchRecord, model: ModelSelection): Promise<void> {
  await inTransaction(database, undefined, async (tx) => {
    const userId = await lockRequest(tx, requestId, agentStatusesBefore("queued"));
    if (!userId || !(await isTurnOf(tx, requestId, turnId))) return;
    const turn = await currentTurnId(tx, requestId);
    // `queued`: quem o passa a `starting` e a `running` e o job do modelo, como num pedido que nasce na rota dele.
    await recordDispatch(tx, requestId, { status: "queued", route: "model", model }, dispatch, 0, turn);
    await enqueueHandOff(tx, requestId, userId, turn, "model", REQUEST_JOBS.model);
  });
}

/** O job do Hermes ou do modelo que o despacho entrega: o do turno numa conversa, o do pedido nos demais. */
async function enqueueHandOff(
  tx: Tx, requestId: string, userId: string, turn: string | undefined, route: "hermes" | "model", kind: string,
): Promise<void> {
  if (turn) return enqueueTurn(tx, requestId, userId, turn, kind, `${kind}:${turn}`);
  await enqueueJobInTransaction(tx, {
    kind, userId, actorId: userId, taskId: requestId, payload: { requestId }, dedupeKey: `${route}:${requestId}`,
  });
}

/** As escolhas do despacho ficam no pedido (com `patch`); as medidas (modelo, latencia), numa entrada de trace. */
async function recordDispatch(
  tx: Tx,
  requestId: string,
  patch: { status?: "queued" | "running"; route?: "hermes" | "model" | "steps"; model?: ModelSelection; stepAgent?: AgentProfileName | null },
  dispatch: DispatchRecord | undefined,
  steps: number,
  turn: string | undefined,
): Promise<void> {
  const { model, latencyMs, ...choices } = dispatch ?? {};
  const data = {
    ...(patch.route ? { route: patch.route } : {}),
    ...(patch.model ? { model: patch.model } : {}),
    ...(patch.stepAgent !== undefined ? { stepAgent: patch.stepAgent } : {}),
    ...(dispatch ? { dispatch: choices } : {}),
  };
  await tx.execute(sql`
    UPDATE tasks SET status = ${patch.status ?? sql`status`}, updated_at = ${NOW}, data = ${jsonMerge(sql.raw("data"), data)}
    WHERE id = ${requestId}`);
  if (dispatch) {
    await appendEntry(tx, requestId, {
      kind: "trace",
      data: { stage: "dispatch", ...(model ? { model } : {}), ...(latencyMs !== undefined ? { latencyMs } : {}), steps },
    }, turn);
  }
}

/**
 * O dono do pedido; nada se o pedido nao existe ou nao esta num dos status `from`. Sem trava de linha: a transacao
 * `IMMEDIATE` e o escritor unico ja seguram o pedido ate o commit.
 */
async function lockRequest(tx: Tx, requestId: string, from: readonly AgentTaskStatus[]): Promise<string | undefined> {
  const found = await tx.get(sql`
    SELECT user_id AS "userId" FROM tasks
    WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN (${sqlList(from)})`, ownerRow);
  return found?.userId;
}

async function insertSteps(tx: Tx, requestId: string, userId: string, steps: readonly NewStep[], turn: string | undefined): Promise<void> {
  for (const step of steps) {
    const input = step.input ?? {};
    await insertAgentTask(tx, {
      id: step.id, userId, kind: "step", status: "queued", name: stepLabel(step.agent),
      data: { agent: step.agent, expected: step.expected, ...(turn ? { turnId: turn } : {}) },
      project: { requestId },
    });
    await tx.execute(taskTaskRelation.insert({ fromTaskId: requestId, toTaskId: step.id, relation: "step" }));
    // O insumo e onde o texto do usuario pode aparecer num passo: os candidatos, o retrato do alvo.
    if (Object.keys(input).length > 0) await appendEntry(tx, step.id, { kind: "input", data: { ...input } });
    await enqueueJobInTransaction(tx, {
      kind: REQUEST_JOBS.step, userId, actorId: userId, taskId: step.id,
      payload: { requestId, stepId: step.id }, dedupeKey: step.id,
    });
  }
}
