import { rmSync, writeFileSync } from "node:fs";
import { AgentWorker, type AgentWorkerOptions, type JobHandler } from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import type { LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../runtime/worker-runtime";

export interface AgentJobsOptions {
  /** O `agents.db`, aberto ja migrado pelo processo. */
  store: AgentsStore;
  /** O handler de cada tipo de job: o ponto onde cada fluxo de IA se registra. So os tipos com handler sao pegos. */
  handlers: Readonly<Record<string, JobHandler>>;
  logger: LogSink;
  /** De quanto em quanto tempo olha a fila. */
  pollMs?: number;
  /** Quantos jobs rodam ao mesmo tempo neste processo. */
  concurrency?: number;
  /** O aviso de cada execucao que parou (ADR 0087); o desligamento espera por ele. */
  onRunStopped?: AgentWorkerOptions["onRunStopped"];
  /**
   * O sinal de vida do laco (`WORKER_ALIVE_FILE`): o arquivo que cada rodada completa renova. O worker nao escuta porta; a
   * sonda do pod olha a idade dele (`ops/production/apps.template.yaml`). Sem valor, nada e escrito.
   */
  aliveFile?: string;
}

export const DEFAULT_AGENT_POLL_MS = 500;

/**
 * O laco que pega os jobs de `agent_jobs` e os roda com os handlers registrados. O `AgentWorker` nao agenda nada: o
 * timer e daqui. Pedir o cancelamento e outro processo (a API) e so chega ao job na consulta do cancelamento do
 * `AgentWorker` (`cancelPollMs` do store, 2 s por padrao, independente do lease): e a latencia do cancelar entre processos.
 */
export function createAgentJobsFeature(options: AgentJobsOptions): WorkerFeature {
  const worker = new AgentWorker({
    store: options.store,
    handlers: options.handlers,
    concurrency: options.concurrency,
    ...(options.onRunStopped ? { onRunStopped: options.onRunStopped } : {}),
    log: (message, error) =>
      options.logger.warn(error === undefined ? message : `${message}: ${error instanceof Error ? error.message : String(error)}`),
  });
  const pollMs = options.pollMs ?? DEFAULT_AGENT_POLL_MS;
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking: Promise<void> | undefined;

  // So depois de a rodada terminar: uma que trava (ou falha sempre) deixa o arquivo envelhecer, com o timer ainda de pe.
  const markAlive = (): void => {
    if (!options.aliveFile) return;
    try {
      writeFileSync(options.aliveFile, "");
    } catch (error) {
      options.logger.warn(`o sinal de vida nao foi escrito: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // Um `tick` por vez; um que falha (o banco ocupado alem do busy_timeout) so e avisado, o seguinte repete.
  const tick = (): void => {
    ticking ??= worker
      .tick()
      .then(
        () => markAlive(),
        (error: unknown) => options.logger.warn(`agent jobs tick failed: ${error instanceof Error ? error.message : String(error)}`),
      )
      .finally(() => {
        ticking = undefined;
      });
  };

  return {
    name: "agent-jobs",
    start() {
      if (options.aliveFile) rmSync(options.aliveFile, { force: true });
      // Sem `unref`: este timer e o que mantem o processo do worker de pe (a varredura do dominio e `unref`).
      timer = setInterval(tick, pollMs);
      tick();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await ticking;
      await worker.shutdown();
    },
  };
}
