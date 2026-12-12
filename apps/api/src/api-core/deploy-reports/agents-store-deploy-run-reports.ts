import type { AgentRun, AgentsStore } from "@repo/agents/store";
import { type DeployRunReportResult, type DeployRunSnapshot, type DeployStepLogRead, isFinishedAgentRun } from "@repo/contracts";
import { DeployLogIncompleteError, DeployLogRemovedError, DeployRunInterruptedError, deployTaskName } from "@repo/domain";
import { type AppendDeployLogInput, type AppendDeployLogOutcome, DEPLOY_RUN_KIND, type DeployRunReports } from "./deploy-run-reports";

/** A fase que a execucao fechada pela varredura (ou pelo `interrupted` do pipeline) carrega: o status dela e `failed`. */
const INTERRUPTED = "interrupted";

const stepsOf = (snapshot: DeployRunSnapshot) => snapshot.sessions.flatMap((session) => session.steps);
const snapshotOf = (run: AgentRun) => run.payload as DeployRunSnapshot;
const isFinished = (run: AgentRun) => isFinishedAgentRun(run.status);

/**
 * `DeployRunReports` sobre o `agents.db`: a execucao `deploy` e idempotente por `external_key = runId`, o instantaneo
 * em andamento troca o `payload` (`runs.update`), o final fecha a execucao uma vez (`settleRun`) e o relato atrasado
 * nunca a reabre (a escrita numa execucao encerrada e recusada pelo store).
 */
export class AgentsStoreDeployRunReports implements DeployRunReports {
  constructor(private readonly store: AgentsStore) {}

  async report(input: { userId: string; runId: string; snapshot: DeployRunSnapshot }): Promise<DeployRunReportResult> {
    const { userId, runId, snapshot } = input;
    let run = await this.store.runs.findByExternalKey(userId, DEPLOY_RUN_KIND, runId);
    let created = false;
    if (!run) {
      // O fim so entra com o log inteiro que ele declara, e a execucao nova ainda nao tem log nenhum.
      if (snapshot.status === "completed" || snapshot.status === "failed") await this.requireCompleteLogs(undefined, snapshot);
      const recorded = await this.store.recordRun({
        userId,
        kind: DEPLOY_RUN_KIND,
        externalKey: runId,
        status: "running",
        phase: "running",
        payload: snapshot,
        meta: { title: deployTaskName(new Date(snapshot.startedAt)), commit: snapshot.commit },
        startedAt: new Date(snapshot.startedAt),
      });
      run = recorded.run;
      created = recorded.created;
      if (created && snapshot.status === "running") return { taskId: run.id, created };
    }

    // A execucao pode ter sido fechada entre a leitura e a escrita (a varredura): o fim da escrita recusada e reler.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (isFinished(run)) return this.afterFinished(run, snapshot, created);
      const next = await this.apply(run, snapshot);
      if (next === "applied") return { taskId: run.id, created };
      run = next;
    }
    return this.afterFinished(run, snapshot, created);
  }

  /** O relato de uma execucao ja encerrada: so o `interrupted` da varredura e final com recusa; o resto e aceito sem mudar nada. */
  private afterFinished(run: AgentRun, snapshot: DeployRunSnapshot, created: boolean): DeployRunReportResult {
    // A interrompida e final (a varredura a fechou e reescreveu o instantaneo): o relato tardio nao a reabre e e recusado,
    // antes de qualquer espera por log; o `interrupted` repetido e aceito sem mexer no que foi reescrito. O que terminou
    // ja tem o instantaneo final aceito: o atrasado, ate o do mesmo status, nao o substitui.
    if (run.phase === INTERRUPTED && snapshot.status !== "interrupted") throw new DeployRunInterruptedError();
    return { taskId: run.id, created };
  }

  /** `"applied"`, ou a execucao como esta agora quando outro escritor a encerrou antes. */
  private async apply(run: AgentRun, snapshot: DeployRunSnapshot): Promise<"applied" | AgentRun> {
    if (snapshot.status === "running") {
      const written = await this.store.runs.update(run.id, { payload: snapshot, phase: "running" }, { userId: run.userId });
      return !written || written.applied ? "applied" : written.run;
    }
    if (snapshot.status === "completed" || snapshot.status === "failed") await this.requireCompleteLogs(run.id, snapshot);
    const finishedAt = snapshot.finishedAt ? new Date(snapshot.finishedAt) : undefined;
    const settled = await this.store.settleRun(
      run.id,
      {
        status: snapshot.status === "completed" ? "succeeded" : "failed",
        phase: snapshot.status,
        ...(snapshot.status === "completed" || !snapshot.conclusion ? {} : { error: snapshot.conclusion }),
        payload: snapshot,
        ...(finishedAt ? { finishedAt } : {}),
      },
      { userId: run.userId },
    );
    return !settled || settled.settled ? "applied" : settled.run;
  }

  /** O instantaneo que fecha a execucao so entra com o log inteiro que ele declara; a interrompida nao espera. */
  private async requireCompleteLogs(runRowId: string | undefined, snapshot: DeployRunSnapshot): Promise<void> {
    const declared = stepsOf(snapshot).filter((step) => step.logBytes > 0);
    if (declared.length === 0) return;
    const received = runRowId === undefined ? {} : await this.store.runLogs.sizes(runRowId);
    const missing = declared.filter((step) => (received[step.id] ?? 0) < step.logBytes);
    if (missing.length > 0) {
      throw new DeployLogIncompleteError(`O log da etapa ${missing.map((step) => step.id).join(", ")} ainda nao chegou inteiro`);
    }
  }

  async appendLog(input: AppendDeployLogInput): Promise<AppendDeployLogOutcome> {
    const { userId, runId, stepId } = input;
    const run = await this.store.runs.findByExternalKey(userId, DEPLOY_RUN_KIND, runId);
    if (!run || !stepsOf(snapshotOf(run)).some((step) => step.id === stepId)) return { outcome: "unknown" };
    // A interrompida e final: o `logBytes` ja foi reescrito para o que chegou, e nada mais e anexado.
    if (run.phase === INTERRUPTED) throw new DeployRunInterruptedError();
    const appended = await this.store.runLogs.append({
      userId,
      runId: run.id,
      stream: stepId,
      offset: input.offset,
      bytes: input.bytes,
      text: input.text,
      receivedAt: input.receivedAt,
    });
    if (appended.outcome === "unknown") return { outcome: "unknown" };
    // A retencao ja apagou o texto desta execucao: texto novo ficaria guardado e legivel.
    if (appended.outcome === "removed") throw new DeployLogRemovedError();
    if (appended.outcome === "gap") return { outcome: "gap", size: appended.size };
    return { outcome: "ok", size: appended.size };
  }

  async detail(userId: string, id: string): Promise<DeployRunSnapshot | undefined> {
    const run = await this.store.runs.get(id, userId);
    return run?.kind === DEPLOY_RUN_KIND ? snapshotOf(run) : undefined;
  }

  async readLog(userId: string, id: string, stepId: string, offset: number): Promise<DeployStepLogRead | undefined> {
    const run = await this.store.runs.get(id, userId);
    if (run?.kind !== DEPLOY_RUN_KIND) return undefined;
    const snapshot = snapshotOf(run);
    const step = stepsOf(snapshot).find((candidate) => candidate.id === stepId);
    if (!step) return undefined;
    const log = await this.store.runLogs.read({ runId: run.id, stream: stepId, offset, userId });
    if (!log) return undefined;
    return {
      chunks: log.chunks.map((chunk) => ({ offset: chunk.offset, bytes: chunk.bytes, text: chunk.text, receivedAt: chunk.receivedAt.toISOString() })),
      nextOffset: log.nextOffset,
      cut: log.truncated,
      running: snapshot.status === "running" && step.state === "running",
      removed: log.removed,
    };
  }
}
