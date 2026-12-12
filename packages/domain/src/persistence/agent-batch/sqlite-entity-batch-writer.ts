import {
  type Artifact,
  type Task,
  EntityBatchConflictError,
  TaskValidationError,
  RecurrenceNotFoundError,
  RecurrenceOwnershipError,
  RecurrenceRevisionConflictError,
} from "../..";
import type {
  EntityBatch,
  EntityBatchResult,
  EntityBatchWriter,
  RecurrenceChange,
  StagedChange,
} from "../../ports";
import { completeCurrentJob } from "../jobs/job-context";
import { insertProject } from "../projects/insert-project";
import { ensurePersonalProject } from "../projects/resolve-project";
import {
  findArtifactByIdempotencyKey,
  insertArtifact,
  inheritTaskProject,
  insertDerivations,
  softDeleteArtifact,
  updateArtifactAggregate,
} from "../artifacts/repositories/sqlite-artifact.repository";
import { scheduleFoodGeneration } from "../artifacts/repositories/food-generation";
import { applySubtaskChanges } from "../tasks/repositories/task-relations";
import {
  findTaskByIdempotencyKey,
  insertTaskAggregate,
  softDeleteTask,
  updateTaskAggregate,
} from "../tasks/repositories/sqlite-task.repository";
import {
  deleteRecurrenceAggregate,
  insertRecurrenceAggregate,
  updateRecurrenceAggregate,
} from "../recurrences/repositories/sqlite-recurrence.repository";
import { c, rowDecoder, sql } from "@repo/sqlite";
import type { Db, Tx } from "../shared/tx";

type TargetTable = "tasks" | "artifacts";

const targetRow = rowDecoder({ id: c.text, revision: c.integer });

export class SqliteEntityBatchWriter implements EntityBatchWriter {
  constructor(private readonly db: Db) {}

  async commit(batch: EntityBatch): Promise<EntityBatchResult> {
    // O que nasce de um pedido fica no projeto dele.
    const scope = batch.requestId ? { requestId: batch.requestId } : undefined;
    return this.db.transaction(async (tx): Promise<EntityBatchResult> => {
      // Um lote reenviado nao grava nada: o que ele trazia ja foi gravado, inteiro, pela primeira vez.
      const replayed = await findReplayed(tx, batch);
      if (replayed) {
        // A repeticao de um lote que caiu antes de abrir a execucao do alimento a repara (a porta e idempotente).
        for (const artifact of replayed.artifacts) scheduleFoodGeneration(tx, artifact);
        await completeCurrentJob(tx);
        return { replayed };
      }

      await lockTargets(tx, "tasks", batch.userId, batch.tasks);
      await lockTargets(tx, "artifacts", batch.userId, batch.artifacts);

      // Os projetos antes de tudo: as entidades apontam para eles.
      await insertProjects(tx, batch.userId, batch.projects ?? []);

      // Artefatos primeiro: as relacoes de uma tarefa apontam para eles.
      for (const artifact of created(batch.artifacts)) {
        await insertArtifact(tx, artifact, scope);
      }
      for (const change of batch.artifacts) {
        if (change.op === "update") {
          await updateArtifactAggregate(tx, change.entity, batch.userId, change.expectedRevision);
        }
      }
      await insertDerivations(tx, batch.derivations ?? []);

      // A serie antes das ocorrencias: elas apontam para ela por `recurrence_id`.
      for (const recurrence of batch.recurrences ?? []) {
        await insertRecurrenceAggregate(tx, recurrence, scope);
      }
      // Antes das ocorrencias novas: a serie revisada libera o dia da primeira delas.
      for (const change of batch.recurrenceChanges ?? []) {
        await applyRecurrenceChange(tx, batch.userId, change);
      }

      try {
        for (const task of created(batch.tasks)) {
          if (!(await insertTaskAggregate(tx, task, undefined, scope))) {
            throw new EntityBatchConflictError(`Tarefa ${task.id} já existe`);
          }
        }
        for (const change of batch.tasks) {
          if (change.op === "update") {
            await updateTaskAggregate(tx, change.entity, batch.userId, change.expectedRevision);
          }
        }
        // Depois de todas as tarefas: uma ponta da hierarquia pode ser uma tarefa nova do lote.
        await applySubtaskChanges(tx, batch.userId, batch.subtasks ?? []);
        // Com as relacoes gravadas, o artefato novo sem projeto escolhido vai para o da tarefa em que nasceu.
        await inheritTaskProject(tx, created(batch.artifacts));
      } catch (error) {
        // Um alvo de relacao que sumiu entre preparar e gravar: o lote inteiro volta.
        if (error instanceof TaskValidationError && /not found/.test(error.message)) {
          throw new EntityBatchConflictError(error.message);
        }
        throw error;
      }

      // O artefato apagado continua ligado à tarefa (soft delete); a leitura o esconde.
      for (const change of batch.artifacts) {
        if (change.op === "delete") await softDeleteArtifact(tx, change.id, batch.userId);
      }
      for (const change of batch.tasks) {
        if (change.op === "delete") await softDeleteTask(tx, change.id, batch.userId);
      }

      await batch.afterWrite?.(tx);
      await completeCurrentJob(tx);
      return {};
    });
  }
}

/**
 * As entidades novas do lote que trazem `idempotencyKey` e que o usuario ja criou. Nenhuma existe: o lote e novo
 * (`undefined`). Todas existem: o lote e uma repeticao, e estas sao as que ja estavam gravadas. So parte existe (ou a
 * mesma chave aparece duas vezes no lote): o lote nao e a repeticao de nada, e e recusado inteiro. A transacao e a do
 * escritor unico, entao nenhuma outra grava a chave entre esta conferencia e o commit.
 */
async function findReplayed(
  tx: Tx,
  batch: EntityBatch,
): Promise<{ tasks: Task[]; artifacts: Artifact[] } | undefined> {
  const newTasks = created(batch.tasks).filter((task) => task.idempotencyKey !== undefined);
  const newArtifacts = created(batch.artifacts).filter(
    (artifact) => artifact.idempotencyKey !== undefined && artifact.userId !== undefined,
  );
  if (newTasks.length + newArtifacts.length === 0) return undefined;

  const keys = [...newTasks, ...newArtifacts].map((entity) => entity.idempotencyKey);
  if (new Set(keys).size !== keys.length) {
    throw new EntityBatchConflictError("A chave de idempotência aparece mais de uma vez no lote");
  }

  const tasks: Task[] = [];
  for (const task of newTasks) {
    const existing = await findTaskByIdempotencyKey(tx, batch.userId, task.idempotencyKey as string);
    if (existing) tasks.push(existing);
  }
  const artifacts: Artifact[] = [];
  for (const artifact of newArtifacts) {
    const existing = await findArtifactByIdempotencyKey(tx, batch.userId, artifact.idempotencyKey as string);
    if (existing) artifacts.push(existing);
  }

  const found = tasks.length + artifacts.length;
  if (found === 0) return undefined;
  if (found < newTasks.length + newArtifacts.length) {
    throw new EntityBatchConflictError("Só parte das chaves de idempotência do lote já foi usada");
  }
  return { tasks, artifacts };
}

/**
 * Os projetos novos do lote. Se outro pedido criou um com o mesmo nome entre o agente ler o catalogo e esta
 * gravacao, o lote volta inteiro e o passo falha com `conflict`; pedir de novo acha o projeto que ficou.
 */
async function insertProjects(tx: Tx, userId: string, created: readonly { id: string; name: string }[]): Promise<void> {
  if (created.length === 0) return;
  await ensurePersonalProject(tx, userId);
  for (const project of created) {
    const taken = await tx.get(sql`SELECT id FROM projects WHERE user_id = ${userId} AND lower(name) = lower(${project.name})`);
    if (taken) throw new EntityBatchConflictError(`O projeto ${project.name} ja existe`);
    await insertProject(tx, { id: project.id, userId, name: project.name, personal: false });
  }
}

async function applyRecurrenceChange(tx: Tx, userId: string, change: RecurrenceChange): Promise<void> {
  try {
    if (change.op === "update") {
      await updateRecurrenceAggregate(tx, change.recurrence, userId, change.expectedRevision, change.fromDay);
    } else {
      await deleteRecurrenceAggregate(tx, change.id, userId, change.fromDay);
    }
  } catch (error) {
    // O lote inteiro volta: quem leu a serie antes de outra requisicao mexer nela tenta de novo.
    if (
      error instanceof RecurrenceRevisionConflictError ||
      error instanceof RecurrenceNotFoundError ||
      error instanceof RecurrenceOwnershipError
    ) {
      throw new EntityBatchConflictError(error.message);
    }
    throw error;
  }
}

function created<T>(changes: readonly StagedChange<T>[]): T[] {
  return changes.flatMap((change) => (change.op === "create" ? [change.entity] : []));
}

/**
 * Confere dono, existencia e revisao dos alvos antes de qualquer escrita. Nao ha trava de linha: a transacao ja
 * segura o escritor unico (`BEGIN IMMEDIATE`), entao nenhuma outra escrita muda os alvos ate o commit.
 */
async function lockTargets<T extends { id: string }>(
  tx: Tx,
  table: TargetTable,
  userId: string,
  changes: readonly StagedChange<T>[],
): Promise<void> {
  const expected = new Map<string, number>();
  for (const change of changes) {
    if (change.op === "update") expected.set(change.entity.id, change.expectedRevision);
    if (change.op === "delete") expected.set(change.id, change.expectedRevision);
  }
  if (expected.size === 0) return;

  const ids = [...expected.keys()];
  const rows = await tx.all(
    sql`SELECT id, revision FROM ${sql.raw(table)}
      WHERE id IN ${sql.in(ids)} AND user_id = ${userId} AND deleted_at IS NULL
      ORDER BY id`,
    targetRow,
  );
  const found = new Map(rows.map((row) => [row.id, row.revision]));
  for (const [id, revision] of expected) {
    if (!found.has(id)) {
      throw new EntityBatchConflictError(`${table}: ${id} não existe mais ou não pertence ao usuário`);
    }
    if (found.get(id) !== revision) {
      throw new EntityBatchConflictError(`${table}: ${id} foi alterado por outra requisição`);
    }
  }
}
