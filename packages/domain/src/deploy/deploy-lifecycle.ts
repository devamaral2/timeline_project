import type { DeployRunSnapshot } from "@repo/contracts";

/**
 * O ciclo de vida da execucao de deploy depois do relato (ADR 0031): a execucao que some vira interrompida e o texto
 * dos logs antigos sai. Os prazos ficam aqui, em constantes; quem varre e o worker (`reported-runs`).
 */

/** Uma execucao `running` sem nenhum relato (instantaneo, batimento ou pedaco de log) por tanto tempo foi interrompida. */
export const DEPLOY_STALE_AFTER_MS = 10 * 60 * 1000;

/** Quanto tempo depois do fim da execucao o texto dos logs e guardado. A tarefa, as etapas e os tempos ficam. */
export const DEPLOY_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** De quanto em quanto tempo a varredura roda (no contexto `agents` do apps/worker, feature `reported-runs`). */
export const DEPLOY_SWEEP_INTERVAL_MS = 60 * 1000;

/** A frase da execucao que a varredura interrompeu: o pipeline nao disse como terminou, porque parou de falar. */
export const DEPLOY_INTERRUPTED_CONCLUSION = "Interrompido: o pipeline deixou de relatar (computador desligado ou reiniciado).";

/**
 * O relato de uma execucao que a API ja deu como interrompida: ela e final, o computador que voltou abre outra execucao.
 * Vira 410, que o relator do pipeline trata como definitivo (nao repete).
 */
export class DeployRunInterruptedError extends Error {
  constructor(message = "A execucao foi interrompida (sem relato por 10 minutos) e nao reabre; o pipeline abre uma nova") {
    super(message);
    this.name = "DeployRunInterruptedError";
  }
}

/**
 * O instantaneo da execucao interrompida: fim e status, as etapas que rodavam viram `stopped` (com o mesmo fim), as
 * que nao rodaram ficam como estao, e o `logBytes` de cada etapa e o tamanho de log que a API recebeu (`received`,
 * em bytes do arquivo): a tela so para de reler quando o instantaneo deixa de ser `running` e o offset alcanca o `logBytes`.
 */
export function interruptedSnapshot(snapshot: DeployRunSnapshot, finishedAt: Date, received: ReadonlyMap<string, number>): DeployRunSnapshot {
  const end = finishedAt.toISOString();
  return {
    ...snapshot,
    status: "interrupted",
    finishedAt: end,
    conclusion: DEPLOY_INTERRUPTED_CONCLUSION,
    sessions: snapshot.sessions.map((session) => ({
      ...session,
      steps: session.steps.map((step) => ({
        ...step,
        ...(step.state === "running" ? { state: "stopped" as const, finishedAt: end } : {}),
        logBytes: received.get(step.id) ?? 0,
      })),
    })),
  };
}
