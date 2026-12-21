/**
 * Os casos do caminho rapido do banco, em portugues, escritos a mao por Claude em 20/12/2026. SINTETICOS: nenhum dado real. A
 * suite comum os roda com respostas de mentira (`db-cases.integration.test.ts`) e a avaliacao (`test/model-eval`), com o modelo
 * de verdade. O `id` e fixo: caso novo ganha o proximo numero.
 */

/**
 * A resposta de mentira do comando, no formato do esquema do caminho rapido: so os campos preenchidos (os demais vao
 * `null`). `task` e o nome de uma tarefa da lista numerada, que vira o campo `tarefa`.
 */
export type FakeCommand = Record<string, unknown> & { task?: string };

/** Um caso do banco rodado de ponta a ponta (roteadora + destino) sobre um `app.db` semeado (`db-scenario.ts`). */
export interface DbCase {
  id: string;
  text: string;
  kind: "consulta" | "criacao" | "edicao";
  /** `rapido`: o caminho rapido deve resolver; `modelo`: o comando e `outro` e o agente de antes deve assumir. */
  path: "rapido" | "modelo";
  reply: FakeCommand;
}

export const DB_CASES: DbCase[] = [
  { id: "db-01", text: "O que eu tenho hoje?", kind: "consulta", path: "rapido", reply: { consulta: "agenda", dia: "hoje" } },
  { id: "db-02", text: "Quais tarefas do projeto Casa ainda não terminei?", kind: "consulta", path: "rapido", reply: { consulta: "pendentes", projeto: "Casa" } },
  { id: "db-03", text: "Tenho alguma tarefa atrasada?", kind: "consulta", path: "rapido", reply: { consulta: "atrasadas" } },
  { id: "db-04", text: "Eu já paguei o aluguel?", kind: "consulta", path: "rapido", reply: { consulta: "buscar", texto: "aluguel" } },
  { id: "db-05", text: "Que horas é a reunião com a Ana?", kind: "consulta", path: "rapido", reply: { consulta: "buscar", texto: "Reunião com a Ana" } },
  { id: "db-06", text: "Mostra minhas anotações do projeto Faculdade.", kind: "consulta", path: "rapido", reply: { consulta: "anotacoes", projeto: "Faculdade" } },
  { id: "db-07", text: "Amanhã tenho dentista às 9h.", kind: "criacao", path: "rapido", reply: { op: "criar", nome: "Dentista", dia: "amanha", hora: "09:00" } },
  { id: "db-08", text: "Cria uma tarefa de comprar ração para o gato no projeto Casa.", kind: "criacao", path: "rapido", reply: { op: "criar", nome: "Comprar ração para o gato", projeto: "Casa" } },
  { id: "db-09", text: "Anota: ideia de app para dividir contas.", kind: "criacao", path: "rapido", reply: { op: "anotar", texto: "ideia de app para dividir contas" } },
  { id: "db-10", text: "Corrida toda segunda às 7h.", kind: "criacao", path: "rapido", reply: { op: "serie", nome: "Corrida", dias: ["segunda"], hora: "07:00" } },
  { id: "db-11", text: "Já paguei o aluguel.", kind: "edicao", path: "rapido", reply: { op: "concluir", task: "Pagar o aluguel" } },
  { id: "db-12", text: "Cancela o treino de hoje.", kind: "edicao", path: "rapido", reply: { op: "cancelar", task: "Treino" } },
  { id: "db-13", text: "Muda o jantar com a Bia para as 21h.", kind: "edicao", path: "rapido", reply: { op: "horario", task: "Jantar com a Bia", hora: "21:00" } },
  { id: "db-14", text: "Move a tarefa do ensaio para o projeto Banda.", kind: "edicao", path: "rapido", reply: { op: "mover", task: "Ensaio", projeto: "Banda" } },
  { id: "db-15", text: "Acrescenta ovos na lista de compras.", kind: "edicao", path: "modelo", reply: { op: "outro" } },
];
