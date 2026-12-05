import type { DeployRunSnapshot, DeployRunStatus, DeploySession, DeployStep, DeployStepState } from "@repo/contracts";

/**
 * As regras do detalhe da tarefa de deploy (ADR 0031), sem CSS nem React: o estado da sessão a partir das etapas, a
 * sessão aberta e a etapa escolhida por padrão, as palavras dos estados, o andamento, as durações e o texto de
 * Informações e de Falha. O Android porta esta função e a confere por fixture gerada daqui.
 */

export type DeploySessionState = "failed" | "running" | "stopped" | "passed" | "pending";

const STEP_STATE_LABELS: Record<DeployStepState, string> = {
  pending: "na fila",
  running: "executando",
  passed: "feito",
  failed: "falhou",
  stopped: "interrompida",
  warning: "aviso",
  skipped: "pulada",
};

const SESSION_STATE_LABELS: Record<DeploySessionState, string> = {
  failed: "falhou",
  running: "executando",
  stopped: "interrompida",
  passed: "feito",
  pending: "na fila",
};

/** Os estados em que a etapa terminou sem falha: o aviso é feito, e a pulada não precisou rodar. */
const FINISHED_WITHOUT_FAILURE: ReadonlySet<DeployStepState> = new Set(["passed", "warning", "skipped"]);

const RUN_STATUS_LABELS: Record<DeployRunStatus, string> = { running: "Executando", completed: "Concluído", failed: "Falhou", interrupted: "Interrompido" };

/** O status do agente no cabeçalho. É o do agente, mas "Executando" no lugar de "Trabalhando": o pipeline executa. */
export function deployRunStatusLabel(status: DeployRunStatus): string {
  return RUN_STATUS_LABELS[status];
}

/** A palavra da etapa: "na fila", "executando", "feito", "falhou", "interrompida", "aviso" ou "pulada". */
export function deployStepStateLabel(state: DeployStepState): string {
  return STEP_STATE_LABELS[state];
}

export function deploySessionStateLabel(state: DeploySessionState): string {
  return SESSION_STATE_LABELS[state];
}

/**
 * Falhou se alguma etapa falhou; senão executando se alguma roda; senão interrompida (estado terminal) se alguma etapa
 * foi interrompida; senão feito se todas terminaram sem falha; senão na fila.
 */
export function deploySessionState(session: DeploySession): DeploySessionState {
  const states = session.steps.map((step) => step.state);
  if (states.includes("failed")) return "failed";
  if (states.includes("running")) return "running";
  if (states.includes("stopped")) return "stopped";
  if (states.length > 0 && states.every((state) => FINISHED_WITHOUT_FAILURE.has(state))) return "passed";
  return "pending";
}

/** A sessão que vem aberta: a que falhou, senão a que roda; sem nenhuma das duas, todas fechadas. */
export function openSessionId(sessions: readonly DeploySession[]): string | null {
  const states = sessions.map((session) => ({ id: session.id, state: deploySessionState(session) }));
  return (states.find((entry) => entry.state === "failed") ?? states.find((entry) => entry.state === "running"))?.id ?? null;
}

/** A etapa escolhida numa sessão: a que falhou, senão a que roda, senão a última. */
export function selectedStepId(session: DeploySession): string | null {
  const { steps } = session;
  return (steps.find((step) => step.state === "failed") ?? steps.find((step) => step.state === "running") ?? steps.at(-1))?.id ?? null;
}

/** Quantas etapas terminaram (qualquer uma que não está na fila nem executando) e quantas há: "5 de 7 etapas". */
export function deployProgress(snapshot: DeployRunSnapshot): { done: number; total: number; label: string } {
  const steps = snapshot.sessions.flatMap((session) => session.steps);
  const done = steps.filter(isFinishedStep).length;
  return { done, total: steps.length, label: `${done} de ${steps.length} ${steps.length === 1 ? "etapa" : "etapas"}` };
}

const isFinishedStep = (step: Pick<DeployStep, "state">): boolean => step.state !== "pending" && step.state !== "running";

/** As etapas da sessão que terminaram sobre o total, com a mesma conta do andamento da execução: "feito · 3/3 etapas". */
export function deploySessionProgress(session: DeploySession): { done: number; total: number } {
  return { done: session.steps.filter(isFinishedStep).length, total: session.steps.length };
}

/** "42 s", "1 min 05 s", "1 h 02 min". */
export function deployDurationLabel(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, "0")} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

type Timed = Pick<DeployStep, "startedAt" | "finishedAt" | "state">;

/** Do começo ao fim; a etapa que roda conta até `now`; a que não começou não tem duração. */
export function deployStepDurationMs(step: Timed, now: Date): number | null {
  if (!step.startedAt) return null;
  const end = step.finishedAt ? new Date(step.finishedAt).getTime() : step.state === "running" ? now.getTime() : null;
  return end === null ? null : Math.max(0, end - new Date(step.startedAt).getTime());
}

/** Do primeiro começo ao último fim das etapas; com etapa rodando, até `now`; sem etapa começada, nada. */
export function deploySessionDurationMs(session: DeploySession, now: Date): number | null {
  const started = session.steps.flatMap((step) => (step.startedAt ? [new Date(step.startedAt).getTime()] : []));
  if (started.length === 0) return null;
  const finished = session.steps.flatMap((step) => (step.finishedAt ? [new Date(step.finishedAt).getTime()] : []));
  const running = session.steps.some((step) => step.state === "running");
  const end = running || finished.length === 0 ? now.getTime() : Math.max(...finished);
  return Math.max(0, end - Math.min(...started));
}

/** A tela só relê o detalhe enquanto o pipeline roda. */
export function isDeployRunning(snapshot: Pick<DeployRunSnapshot, "status">): boolean {
  return snapshot.status === "running";
}

/** O tempo decorrido da execução: do começo ao fim, ou até `now` enquanto roda. */
export function deployRunElapsedMs(snapshot: DeployRunSnapshot, now: Date): number {
  const end = snapshot.finishedAt ? new Date(snapshot.finishedAt).getTime() : now.getTime();
  return Math.max(0, end - new Date(snapshot.startedAt).getTime());
}

const COMMIT_SHORT_LENGTH = 9;
/** O host do `braid-deploy`: o instantâneo não o carrega, e o pipeline só tem este. */
const DEPLOY_DESTINATION = "braid-deploy";
const NO_VALUE = "—";

const hasStep = (snapshot: DeployRunSnapshot, id: string): boolean => snapshot.sessions.some((session) => session.steps.some((step) => step.id === id));

/** As Informações: o commit curto com a mensagem, o disparo, o destino e se os testes do mobile rodaram. */
export function deployRunFacts(snapshot: DeployRunSnapshot): { commit: string; message: string; trigger: string; destination: string; mobileTests: "sim" | "não" } {
  return {
    commit: snapshot.commit.slice(0, COMMIT_SHORT_LENGTH),
    message: snapshot.message,
    trigger: snapshot.trigger === "timer" ? "automático, a cada 2 minutos" : "manual",
    destination: hasStep(snapshot, "deploy") ? DEPLOY_DESTINATION : NO_VALUE,
    mobileTests: hasStep(snapshot, "mobile") ? "sim" : "não",
  };
}

/**
 * "Começou às 10:00" e, quando falhou, "e parou às 10:09"; se a falha veio antes de o deploy começar, "Nada foi
 * implantado." `clock` formata um instante como HH:MM no fuso da timeline.
 */
export function deployStartedLine(snapshot: DeployRunSnapshot, clock: (instant: string) => string): string {
  const started = `Começou às ${clock(snapshot.startedAt)}`;
  if (snapshot.status !== "failed" || !snapshot.finishedAt) return started;
  const stopped = `${started} e parou às ${clock(snapshot.finishedAt)}.`;
  const deployStep = snapshot.sessions.flatMap((session) => session.steps).find((step) => step.id === "deploy");
  const neverDeployed = deployStep !== undefined && (deployStep.state === "pending" || deployStep.state === "skipped");
  return neverDeployed ? `${stopped} Nada foi implantado.` : stopped;
}

const TIMER_NOTICE = "O commit ficou marcado como falho: o timer não repete até a main mudar.";

/** A seção Falha: só quando o deploy falhou, com a conclusão do pipeline, a etapa que falhou e o aviso do timer. */
export function deployFailure(snapshot: DeployRunSnapshot): { conclusion: string | null; stepName: string | null; timerNotice: string } | null {
  if (snapshot.status !== "failed") return null;
  const failedStep = snapshot.sessions.flatMap((session) => session.steps).find((step) => step.state === "failed");
  return { conclusion: snapshot.conclusion, stepName: failedStep?.name ?? null, timerNotice: TIMER_NOTICE };
}
