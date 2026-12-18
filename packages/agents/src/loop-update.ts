/**
 * O vocabulario do laco que `runLoop` e o escritor do log (`RunLogWriter`) dividem, sem o pi nem o banco. Os nomes das
 * atualizacoes sao os do log da execucao (`@repo/contracts/agent-runs`, que os agentes nao importam: a lista de gatilhos
 * abaixo e a dos contratos, e `test/general-agent` confere).
 */

/** Por que o contexto foi resumido: o limite da janela, o estouro ou o `/compact`. */
export const COMPACTION_TRIGGERS = ["auto", "overflow", "manual"] as const;
export type CompactionTrigger = (typeof COMPACTION_TRIGGERS)[number];

/**
 * Uma atualizacao do laco, que o escritor grava no log da execucao: a conversa do pi (`text`, `tool.*`) e os dois avisos do
 * proprio laco (`message.discarded`, `run.resumed`).
 */
export type LoopUpdate =
  | { type: "text"; delta: string }
  | { type: "tool.started"; toolCallId: string; name: string; args: unknown }
  | { type: "tool.finished"; toolCallId: string; name: string; isError: boolean; replayed?: boolean }
  | { type: "message.discarded"; stopReason: string; error?: string }
  | { type: "run.resumed"; unansweredToolCalls: string[] };
