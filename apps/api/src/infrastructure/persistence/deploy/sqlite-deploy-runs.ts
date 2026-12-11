import type { DeployRunReportResult, DeployRunSnapshot, DeployStepLogRead } from "@repo/contracts";
import { c, NOW, rowDecoder, sql } from "@repo/sqlite";
import { ulid } from "ulid";
import { DeployRunInterruptedError, interruptedSnapshot } from "../../../api-core/deploy/deploy-lifecycle";
import { DEPLOY_LOG_CAPS, DeployLogIncompleteError, type DeployLogCaps, type DeployRuns } from "../../../api-core/deploy/deploy-runs";
import { before, onCloseSituation } from "../requests/agent-status-sql";
import { deployLogChunks, deployRuns, tasks } from "@repo/domain/persistence";
import { resolveProjectId } from "@repo/domain/persistence";
import type { Db, Tx } from "@repo/domain/persistence";

const existingRow = rowDecoder({ taskId: c.text });
const ownedRow = rowDecoder({ userId: c.text, snapshot: c.json<DeployRunSnapshot>() });
const ownedRunRow = rowDecoder({ userId: c.text, runId: c.text, snapshot: c.json<DeployRunSnapshot>(), logsRemoved: c.boolean });
const runKeyRow = rowDecoder({ userId: c.text, runId: c.text });
const staleRow = rowDecoder({ taskId: c.text, snapshot: c.json<DeployRunSnapshot>(), updatedAt: c.timestamp });
const statusRow = rowDecoder({ status: c.text });
const appendRunRow = rowDecoder({ snapshot: c.json<DeployRunSnapshot>(), status: c.text, logsRemoved: c.boolean });
const logRow = rowDecoder({ received: c.integer, cut: c.boolean });
const receivedRow = rowDecoder({ stepId: c.text, received: c.integer });
const totalRow = rowDecoder({ total: c.integer });
const sizeRow = rowDecoder({ offset: c.integer, bytes: c.integer });
const chunkRow = rowDecoder({ offset: c.integer, bytes: c.integer, text: c.text, receivedAt: c.timestamp });

const stepsOf = (snapshot: DeployRunSnapshot) => snapshot.sessions.flatMap((session) => session.steps);
const textBytes = (text: string) => Buffer.byteLength(text, "utf8");

/**
 * O estado da execucao de deploy no SQLite: uma linha em `deploy_runs` por execucao e a tarefa de agente `deploy`
 * dela, gravadas juntas na mesma transacao do escritor unico.
 */
export class SqliteDeployRuns implements DeployRuns {
  constructor(
    private readonly db: Db,
    private readonly caps: DeployLogCaps = DEPLOY_LOG_CAPS,
  ) {}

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
      // O instantaneo que fecha a execucao so entra com o log inteiro que ele declara: a tarefa so vira concluida (ou
      // falhou) depois que o log chegou. A interrompida nao espera: o pipeline que morreu nao completa o que faltou.
      const existing = await tx.get(
        sql`SELECT task_id AS "taskId" FROM deploy_runs WHERE user_id = ${userId} AND run_id = ${runId}`,
        existingRow,
      );
      // A execucao interrompida e final (a varredura a fechou e reescreveu o instantaneo): o relato tardio nao a reabre
      // e e recusado, antes de qualquer espera por log; o `interrupted` repetido e aceito sem mexer no que foi reescrito.
      if (existing) {
        const current = await tx.get(sql`SELECT status FROM tasks WHERE id = ${existing.taskId}`, statusRow);
        if (current?.status === "interrupted") {
          if (snapshot.status !== "interrupted") throw new DeployRunInterruptedError();
          return { taskId: existing.taskId, created: false };
        }
        // O que terminou ja tem o instantaneo final aceito: o atrasado, ate o do mesmo status, nao o substitui (o detalhe
        // nao volta a um estado mais velho) e o repetido idêntico segue 200.
        if (current?.status === "completed" || current?.status === "failed") return { taskId: existing.taskId, created: false };
      }
      if (snapshot.status === "completed" || snapshot.status === "failed") await this.requireCompleteLogs(tx, userId, runId, snapshot);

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

  private async requireCompleteLogs(tx: Tx, userId: string, runId: string, snapshot: DeployRunSnapshot): Promise<void> {
    const declared = stepsOf(snapshot).filter((step) => step.logBytes > 0);
    if (declared.length === 0) return;
    const rows = await tx.all(sql`SELECT step_id AS "stepId", received FROM deploy_step_logs WHERE user_id = ${userId} AND run_id = ${runId}`, receivedRow);
    const received = new Map(rows.map((row) => [row.stepId, row.received]));
    const missing = declared.filter((step) => (received.get(step.id) ?? 0) < step.logBytes);
    if (missing.length > 0) {
      throw new DeployLogIncompleteError(`O log da etapa ${missing.map((step) => step.id).join(", ")} ainda nao chegou inteiro`);
    }
  }

  async appendLog(input: Parameters<DeployRuns["appendLog"]>[0]): ReturnType<DeployRuns["appendLog"]> {
    const { userId, runId, stepId, offset, bytes, text, receivedAt } = input;
    return this.db.transaction(async (tx) => {
      const run = await tx.get(sql`
        SELECT d.snapshot AS snapshot, t.status AS status, d.logs_removed_at IS NOT NULL AS "logsRemoved"
        FROM deploy_runs d JOIN tasks t ON t.id = d.task_id
        WHERE d.user_id = ${userId} AND d.run_id = ${runId}`, appendRunRow);
      if (!run || !stepsOf(run.snapshot).some((step) => step.id === stepId)) return { outcome: "unknown" } as const;
      // A execucao interrompida e final: o `logBytes` ja foi reescrito para o que chegou, e nada mais e anexado.
      if (run.status === "interrupted") return { outcome: "interrupted" } as const;
      // A retencao ja apagou o texto desta execucao e a varredura nao a revisita: texto novo ficaria guardado e legivel.
      if (run.logsRemoved) return { outcome: "removed" } as const;

      const where = sql`user_id = ${userId} AND run_id = ${runId} AND step_id = ${stepId}`;
      await tx.execute(sql`INSERT OR IGNORE INTO deploy_step_logs (user_id, run_id, step_id) VALUES (${userId}, ${runId}, ${stepId})`);
      const log = (await tx.get(sql`SELECT received, cut FROM deploy_step_logs WHERE ${where}`, logRow)) as { received: number; cut: boolean };
      if (offset < log.received) return { outcome: "duplicate", size: log.received } as const;
      if (offset > log.received) return { outcome: "gap", size: log.received } as const;

      // O NUL nao cabe no texto do SQLite; o deslocamento conta o arquivo, entao tirar o NUL nao o desloca.
      const stored = text.replaceAll("\u0000", "");
      const size = log.received + bytes;
      await tx.execute(deployLogChunks.insert({ userId, runId, stepId, diskOffset: offset, diskBytes: bytes, text: stored, textBytes: textBytes(stored), receivedAt }));
      await tx.execute(sql`UPDATE deploy_step_logs SET received = ${size} WHERE ${where}`);
      await this.trim(tx, userId, runId, stepId);
      // O relato de log tambem e sinal de vida da execucao.
      await tx.execute(sql`UPDATE deploy_runs SET updated_at = ${NOW} WHERE user_id = ${userId} AND run_id = ${runId}`);
      return { outcome: "appended", size } as const;
    });
  }

  /**
   * Os tetos: a etapa guarda ate `stepBytes`, e a execucao ate `runBytes` somando as etapas (cada etapa guarda ao menos
   * `floorBytes`, para nao ficar sem comeco e fim). Passando, o comeco (os primeiros pedacos, ate `headBytes`) fica, o
   * ultimo pedaco fica, e se apagam os mais antigos do meio.
   */
  private async trim(tx: Tx, userId: string, runId: string, stepId: string): Promise<void> {
    const others = (await tx.get(sql`
      SELECT coalesce(sum(text_bytes), 0) AS total FROM deploy_log_chunks
      WHERE user_id = ${userId} AND run_id = ${runId} AND step_id <> ${stepId}`, totalRow))?.total ?? 0;
    const allowance = Math.min(this.caps.stepBytes, Math.max(this.caps.floorBytes, this.caps.runBytes - others));
    // A soma e uma agregacao no SQLite: so passando do teto a lista de pedacos e lida (a execucao comum nunca passa).
    const stored = (await tx.get(sql`
      SELECT coalesce(sum(text_bytes), 0) AS total FROM deploy_log_chunks
      WHERE user_id = ${userId} AND run_id = ${runId} AND step_id = ${stepId}`, totalRow))?.total ?? 0;
    if (stored <= allowance) return;
    const chunks = await tx.all(sql`
      SELECT disk_offset AS "offset", text_bytes AS bytes FROM deploy_log_chunks
      WHERE user_id = ${userId} AND run_id = ${runId} AND step_id = ${stepId} ORDER BY disk_offset`, sizeRow);
    let total = stored;

    // O comeco: os primeiros pedacos, contiguos, enquanto a soma cabe em `headBytes` (sempre o primeiro).
    let head = 0;
    let headSum = 0;
    while (head < chunks.length && (head === 0 || headSum + (chunks[head] as { bytes: number }).bytes <= this.caps.headBytes)) {
      headSum += (chunks[head] as { bytes: number }).bytes;
      head++;
    }
    const dropped: number[] = [];
    for (let index = head; index < chunks.length - 1 && total > allowance; index++) {
      const chunk = chunks[index] as { offset: number; bytes: number };
      total -= chunk.bytes;
      dropped.push(chunk.offset);
    }
    if (dropped.length === 0) return;
    await tx.execute(sql`
      DELETE FROM deploy_log_chunks
      WHERE user_id = ${userId} AND run_id = ${runId} AND step_id = ${stepId} AND disk_offset IN ${sql.in(dropped)}`);
    await tx.execute(sql`UPDATE deploy_step_logs SET cut = 1 WHERE user_id = ${userId} AND run_id = ${runId} AND step_id = ${stepId}`);
  }

  async readLog(input: Parameters<DeployRuns["readLog"]>[0]): ReturnType<DeployRuns["readLog"]> {
    const { taskId, stepId, offset } = input;
    const found = await this.db.get(sql`
      SELECT t.user_id AS "userId", d.run_id AS "runId", d.snapshot AS snapshot, d.logs_removed_at IS NOT NULL AS "logsRemoved"
      FROM tasks t JOIN deploy_runs d ON d.task_id = t.id
      WHERE t.id = ${taskId} AND t.kind = 'deploy' AND t.deleted_at IS NULL`, ownedRunRow);
    if (!found) return undefined;
    const step = stepsOf(found.snapshot).find((candidate) => candidate.id === stepId);
    if (!step) return { userId: found.userId, log: undefined };

    const where = sql`user_id = ${found.userId} AND run_id = ${found.runId} AND step_id = ${stepId}`;
    const log = await this.db.get(sql`SELECT received, cut FROM deploy_step_logs WHERE ${where}`, logRow);
    // O leitor nao e o escritor: um anexo pode cair entre a leitura do tamanho e a dos pedacos. So entram os que comecam
    // antes do tamanho lido (o escritor unico anexa sempre em `received` ou depois), para que `nextOffset` seja de fato
    // onde o cliente continua e nenhum pedaco chegue duas vezes.
    const received = log?.received ?? 0;
    const chunks = await this.db.all(sql`
      SELECT disk_offset AS "offset", disk_bytes AS bytes, text, received_at AS "receivedAt" FROM deploy_log_chunks
      WHERE ${where} AND disk_offset >= ${offset} AND disk_offset < ${received} ORDER BY disk_offset`, chunkRow);
    const result: DeployStepLogRead = {
      chunks: chunks.map((chunk) => ({ offset: chunk.offset, bytes: chunk.bytes, text: chunk.text, receivedAt: chunk.receivedAt.toISOString() })),
      nextOffset: received,
      cut: log?.cut ?? false,
      running: found.snapshot.status === "running" && step.state === "running",
      // Removido so a etapa que tinha texto: a que nunca recebeu log nao tem o que mostrar nem o que ter perdido.
      removed: found.logsRemoved && received > 0,
    };
    return { userId: found.userId, log: result };
  }
  async interruptStale(silentSince: Date): Promise<number> {
    const candidates = await this.db.all(sql`
      SELECT d.user_id AS "userId", d.run_id AS "runId" FROM deploy_runs d JOIN tasks t ON t.id = d.task_id
      WHERE t.kind = 'deploy' AND t.status = 'running' AND t.deleted_at IS NULL AND d.updated_at <= ${silentSince}`, runKeyRow);
    let interrupted = 0;
    for (const run of candidates) {
      if (await this.db.transaction((tx) => this.interrupt(tx, run, silentSince))) interrupted++;
    }
    return interrupted;
  }

  /** Confere de novo dentro da transacao (um relato pode ter chegado depois da lista) e fecha tarefa e instantaneo juntos. */
  private async interrupt(tx: Tx, run: { userId: string; runId: string }, silentSince: Date): Promise<boolean> {
    const found = await tx.get(sql`
      SELECT d.task_id AS "taskId", d.snapshot AS snapshot, d.updated_at AS "updatedAt"
      FROM deploy_runs d JOIN tasks t ON t.id = d.task_id
      WHERE d.user_id = ${run.userId} AND d.run_id = ${run.runId} AND t.status = 'running' AND d.updated_at <= ${silentSince}`, staleRow);
    if (!found) return false;
    const rows = await tx.all(sql`SELECT step_id AS "stepId", received FROM deploy_step_logs WHERE user_id = ${run.userId} AND run_id = ${run.runId}`, receivedRow);
    // O fim e o do ultimo relato: e o ultimo instante em que se soube que a execucao vivia.
    const snapshot = interruptedSnapshot(found.snapshot, found.updatedAt, new Map(rows.map((row) => [row.stepId, row.received])));
    await tx.execute(sql`
      UPDATE tasks SET status = 'interrupted', situation = ${onCloseSituation(sql`'interrupted'`)}, finished_at = ${found.updatedAt}, updated_at = ${NOW}
      WHERE id = ${found.taskId} AND actor = 'agent' AND kind = 'deploy' AND status IN ${before("interrupted")}`);
    await tx.execute(sql`UPDATE deploy_runs SET snapshot = ${sql.json(snapshot)} WHERE user_id = ${run.userId} AND run_id = ${run.runId}`);
    return true;
  }

  async removeExpiredLogs(finishedBefore: Date): Promise<number> {
    const expired = await this.db.all(sql`
      SELECT d.user_id AS "userId", d.run_id AS "runId" FROM deploy_runs d JOIN tasks t ON t.id = d.task_id
      WHERE t.kind = 'deploy' AND t.status <> 'running' AND t.finished_at IS NOT NULL AND t.finished_at <= ${finishedBefore}
        AND d.logs_removed_at IS NULL`, runKeyRow);
    for (const run of expired) {
      await this.db.transaction(async (tx) => {
        await tx.execute(sql`DELETE FROM deploy_log_chunks WHERE user_id = ${run.userId} AND run_id = ${run.runId}`);
        await tx.execute(sql`UPDATE deploy_runs SET logs_removed_at = ${NOW} WHERE user_id = ${run.userId} AND run_id = ${run.runId}`);
      });
    }
    return expired.length;
  }
}
