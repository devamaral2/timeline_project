import type { DeployRunReportResult, DeployRunSnapshot } from "@repo/contracts";
import { c, NOW, rowDecoder, sql } from "@repo/sqlite";
import { ulid } from "ulid";
import type { DeployRuns } from "../../../api-core/deploy/deploy-runs";
import { before, onCloseSituation } from "../requests/agent-status-sql";
import { deployRuns, tasks } from "../database/tables";
import { resolveProjectId } from "../projects/resolve-project";
import type { Db } from "../shared/tx";

const existingRow = rowDecoder({ taskId: c.text });
const ownedRow = rowDecoder({ userId: c.text, snapshot: c.json<DeployRunSnapshot>() });

/**
 * O estado da execucao de deploy no SQLite: uma linha em `deploy_runs` por execucao e a tarefa de agente `deploy`
 * dela, gravadas juntas na mesma transacao do escritor unico.
 */
export class SqliteDeployRuns implements DeployRuns {
  constructor(private readonly db: Db) {}

  async ofTask(taskId: string): Promise<{ userId: string; snapshot: DeployRunSnapshot } | undefined> {
    // O dono e o da tarefa (a leitura de tarefa decide por ele), e a tarefa apagada nao tem detalhe.
    return this.db.get(sql`
      SELECT t.user_id AS "userId", d.snapshot AS snapshot
      FROM tasks t JOIN deploy_runs d ON d.task_id = t.id
      WHERE t.id = ${taskId} AND t.kind = 'deploy' AND t.deleted_at IS NULL`, ownedRow);
  }

  async report(input: Parameters<DeployRuns["report"]>[0]): Promise<DeployRunReportResult> {
    const { userId, runId, snapshot } = input;
    // Terminada, a execucao tem fim: o do instantaneo ou, se o pipeline o esqueceu, o do relato.
    const closing = snapshot.status !== "running";
    const finishedAt = snapshot.finishedAt ? new Date(snapshot.finishedAt) : closing ? NOW : undefined;
    return this.db.transaction(async (tx) => {
      const existing = await tx.get(
        sql`SELECT task_id AS "taskId" FROM deploy_runs WHERE user_id = ${userId} AND run_id = ${runId}`,
        existingRow,
      );

      if (!existing) {
        const taskId = ulid();
        const projectId = await resolveProjectId(tx, { userId });
        await tx.execute(tasks.insert({
          id: taskId, userId, projectId, actor: "agent", kind: "deploy", status: snapshot.status, name: input.taskName,
          data: { runId, commit: snapshot.commit }, startedAt: new Date(snapshot.startedAt), ...(finishedAt ? { finishedAt } : {}),
        }));
        await tx.execute(deployRuns.insert({ userId, runId, taskId, snapshot }));
        return { taskId, created: true };
      }

      // So caminha pela tabela de transicoes: a execucao que terminou nao volta a rodar por um instantaneo atrasado.
      await tx.execute(sql`
        UPDATE tasks SET status = ${snapshot.status}, situation = ${onCloseSituation(sql`${snapshot.status}`)},
          finished_at = ${finishedAt ?? sql`finished_at`}, updated_at = ${NOW}
        WHERE id = ${existing.taskId} AND actor = 'agent' AND kind = 'deploy' AND status IN ${before(snapshot.status)}`);
      // O instantaneo acompanha a tarefa: so o que concorda com o status dela substitui o guardado, para o atrasado
      // nao deixar a sessao mostrando uma etapa rodando numa execucao ja terminada.
      await tx.execute(sql`
        UPDATE deploy_runs SET snapshot = ${sql.json(snapshot)}, updated_at = ${NOW}
        WHERE user_id = ${userId} AND run_id = ${runId}
          AND EXISTS (SELECT 1 FROM tasks WHERE id = ${existing.taskId} AND status = ${snapshot.status})`);
      return { taskId: existing.taskId, created: false };
    });
  }
}
