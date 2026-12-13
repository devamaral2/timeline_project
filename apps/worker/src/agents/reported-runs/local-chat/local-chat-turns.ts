import type { AgentsStore } from "@repo/agents/store";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../../runtime/worker-runtime";
import { LOCAL_CHAT_SWEEP_INTERVAL_MS, SweepLocalChatTurnsUseCase } from "./sweep-local-chat-turns";

export interface LocalChatTurnsOptions {
  /** O `agents.db`, aberto ja migrado pelo processo. */
  store: AgentsStore;
  logger: LogSink;
  /** De quanto em quanto tempo varre. Sem valor, um minuto. */
  intervalMs?: number;
  /** O relogio do prazo sem relato (5 minutos): os testes o controlam. */
  clock?: () => Date;
}

/**
 * A varredura do ciclo de vida do chat local (ADR 0032, D9 da #354): o turno aberto cujo desktop parou de relatar vira
 * interrompido. Trabalho sobre o `agents.db`, sem IA e sem `app.db`: mora no contexto `agents`, feature `reported-runs`,
 * ao lado das outras execucoes que um relator de fora conta (antes rodava no processo da API).
 */
export function createLocalChatTurnsFeature(options: LocalChatTurnsOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.intervalMs ?? LOCAL_CHAT_SWEEP_INTERVAL_MS;
  const sweeper = new LifecycleSweeper(new SweepLocalChatTurnsUseCase(options.store, options.clock), options.logger, intervalMs, "Local chat");
  return {
    name: "local-chat-turns",
    intervalMs,
    start: () => sweeper.start(),
    stop: () => sweeper.stop(),
  };
}
