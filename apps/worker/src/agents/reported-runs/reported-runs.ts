import type { AgentsStore } from "@repo/agents/store";
import { DEPLOY_SWEEP_INTERVAL_MS } from "@repo/domain";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../runtime/worker-runtime";
import { SweepReportedRunsUseCase } from "./sweep-reported-runs";

export interface ReportedRunsOptions {
  /** O `agents.db`, aberto ja migrado pelo processo. */
  store: AgentsStore;
  logger: LogSink;
  /** De quanto em quanto tempo varre. Sem valor, o do deploy (um minuto). */
  intervalMs?: number;
  /** O relogio das idades (10 minutos sem relato, 30 dias de log e de conteudo de fora): os testes o controlam. */
  clock?: () => Date;
}

/**
 * A varredura do ciclo de vida das execucoes que um relator de fora conta (hoje o deploy do pipeline, ADR 0031): a
 * `running` sem relato por 10 minutos vira interrompida e o texto dos logs com 30 dias sai. Nenhum job as conduz, entao
 * ninguem mais fecha a que o relator abandonou. A mesma volta tira das execucoes de agente encerradas ha 30 dias o que veio
 * de fora (spec #534). Trabalho sobre o `agents.db`, sem IA e sem `app.db`: mora aqui (D9 da
 * #354), no lugar do contexto `domain`, onde rodava quando o deploy era tarefa do `app.db`.
 */
export function createReportedRunsFeature(options: ReportedRunsOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.intervalMs ?? DEPLOY_SWEEP_INTERVAL_MS;
  const sweeper = new LifecycleSweeper(new SweepReportedRunsUseCase(options.store, options.clock), options.logger, intervalMs, "Reported runs");
  return {
    name: "reported-runs",
    intervalMs,
    start: () => sweeper.start(),
    stop: () => sweeper.stop(),
  };
}
