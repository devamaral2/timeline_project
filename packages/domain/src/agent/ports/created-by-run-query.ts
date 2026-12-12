/**
 * O que uma execucao de agente criou em `app.db`: os ids das tarefas e dos artefatos gravados com o id dela em
 * `created_by_run_id`. E uma leitura so de `app.db`: a execucao mora em outro arquivo (`agents.db`), e quem compoe o
 * detalhe faz duas consultas independentes, sem juntar bancos.
 */
export interface CreatedByRunQuery {
  /** As tarefas vivas do usuario criadas pela execucao, da mais antiga para a mais nova. */
  taskIdsOf(userId: string, runId: string): Promise<string[]>;
  /** Os artefatos vivos do usuario criados pela execucao, do mais antigo para o mais novo. */
  artifactIdsOf(userId: string, runId: string): Promise<string[]>;
}
