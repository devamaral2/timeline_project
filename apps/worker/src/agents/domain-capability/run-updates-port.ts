/** Uma tarefa ou artefato que uma chamada de ferramenta tocou. O nome nao vai: a leitura o resolve no `app.db` de agora. */
export interface TouchedEntity {
  kind: "task" | "artifact";
  id: string;
  artifactType?: string;
  operation: "create" | "update" | "delete";
  /** A outra ponta de cada ligacao feita pela chamada (o alimento da refeicao, a nota da tarefa). */
  linkedTo: { kind: "task" | "artifact"; id: string }[];
}

/**
 * Onde a capability de dominio registra o que tocou, como atualizacoes `entity.touched` da execucao (contrato de
 * `@repo/contracts/agent-runs`). E uma porta pequena de proposito: o store do `agents.db` a implementa no handler de cada
 * fluxo, e a capability so conhece esta forma.
 *
 * `recordTouched` precisa ser idempotente por `(runId, toolCallId)`: a capability a chama sempre que a ferramenta termina,
 * inclusive quando a chamada e a repeticao de uma ja gravada (o worker caiu entre gravar em `app.db` e registrar), e quem
 * implementa nao pode acrescentar a mesma atualizacao duas vezes.
 */
export interface RunUpdatesPort {
  recordTouched(input: { runId: string; toolCallId: string; entities: readonly TouchedEntity[] }): Promise<void>;
}
