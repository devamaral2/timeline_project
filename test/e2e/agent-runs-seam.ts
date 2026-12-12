import { type AgentsStore as AgentsStoreType, type JobFence, type JobOutcome } from "../../packages/agents/dist/store";
import { AgentsStore, openUpToDateAgentsDatabase } from "../../packages/agents/dist/store";
import { openUpToDateAppDatabase } from "../../packages/domain/dist/persistence";
import { sql } from "../../packages/sqlite/dist";

/**
 * A costura do e2e com o worker de agentes. O e2e nao sobe o worker (nem o modelo): a API e a tela sao as de verdade, e
 * quem faz o papel do worker e este modulo, pelos mesmos repositorios do `agents.db` que o worker usa (`@repo/agents/store`,
 * sem pi). O cenario pega o job da execucao (`claimRun`), grava o que o agente faria (`appendUpdates`), liga ao que ela
 * criou (`linkCreatedRecords`) e fecha (`finishRun`). Nenhum codigo de producao ganha um desvio para isso.
 */

function agentsStore(): AgentsStoreType {
  const path = process.env.E2E_AGENTS_DATABASE_PATH;
  if (!path) throw new Error("E2E agents database was not started by Playwright globalSetup");
  return new AgentsStore(openUpToDateAgentsDatabase(path));
}

/** Abre o `agents.db`, roda `work` e fecha: cada passo do cenario tem a sua conexao, como cada processo da producao. */
export async function withAgentsStore<T>(work: (store: AgentsStoreType) => Promise<T>): Promise<T> {
  const store = agentsStore();
  try {
    return await work(store);
  } finally {
    await store.database.close();
  }
}

/**
 * Pega o job desta execucao, e so dele (um `claim` geral levaria o de outro cenario que roda ao mesmo tempo): job e
 * execucao passam a `running` e o lease e o fencing token sao os do `claim` de verdade, escritos do mesmo jeito.
 */
export async function claimRun(runId: string): Promise<JobFence> {
  return withAgentsStore(async (store) => {
    const at = new Date();
    const claimed = await store.database.transaction(async (tx) => {
      const result = await tx.execute<{ id: string; fencingToken: number }>(
        sql`UPDATE agent_jobs SET status = 'running', attempts = attempts + 1, fencing_token = fencing_token + 1,
            lease_until = ${new Date(at.getTime() + store.leaseMs)}, updated_at = ${at}
          WHERE run_id = ${runId} AND status = 'queued' AND cancel_requested = 0
          RETURNING id, fencing_token AS "fencingToken"`,
      );
      if (result.rows.length > 0) {
        await tx.execute(sql`UPDATE agent_runs SET status = 'running', started_at = coalesce(started_at, ${at}), updated_at = ${at} WHERE id = ${runId}`);
      }
      return result.rows[0];
    });
    if (!claimed) throw new Error(`Nao ha job na fila para a execucao ${runId}`);
    return { jobId: claimed.id, fencingToken: claimed.fencingToken };
  });
}

/** O que o agente faria: linhas do log, gravadas com o fencing token do job que o cenario pegou. */
export async function appendUpdates(runId: string, fence: JobFence, entries: { type: string; payload?: unknown }[]): Promise<void> {
  await withAgentsStore((store) => store.log.append(runId, entries, fence));
}

/** A mensagem do assistente como o runtime a grava: o formato do pi, do qual a API tira so o papel e o texto. */
export const assistantMessage = (text: string) => ({
  type: "message",
  payload: { message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" } },
});

export async function finishRun(fence: JobFence, outcome: JobOutcome): Promise<void> {
  await withAgentsStore((store) => store.jobs.complete(fence, outcome));
}

/** A execucao como esta no `agents.db`, para o cenario conferir o que a tela pediu. */
export async function readRun(runId: string) {
  return withAgentsStore(async (store) => ({
    run: await store.runs.get(runId),
    job: await store.jobs.forRun(runId),
  }));
}

/**
 * Marca tarefas e artefatos que a API ja criou como feitos pela execucao (`created_by_run_id`, que o `POST` publico nao
 * aceita: so o agente grava esse campo). E o unico atalho do e2e no `app.db`.
 */
export async function linkCreatedRecords(runId: string, records: { taskIds?: string[]; artifactIds?: string[] }): Promise<void> {
  const path = process.env.E2E_API_DATABASE_PATH;
  if (!path) throw new Error("E2E api database was not started by Playwright globalSetup");
  const database = openUpToDateAppDatabase(path);
  try {
    for (const id of records.taskIds ?? []) await database.execute(sql`UPDATE tasks SET created_by_run_id = ${runId} WHERE id = ${id}`);
    for (const id of records.artifactIds ?? []) await database.execute(sql`UPDATE artifacts SET created_by_run_id = ${runId} WHERE id = ${id}`);
  } finally {
    await database.close();
  }
}
