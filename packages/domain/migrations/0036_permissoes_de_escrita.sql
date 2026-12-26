-- As permissoes que cada pessoa deu para o agente escrever num servico externo com a chave dela (spec #569, ADR 0095, #571).
-- So a sessao da pessoa as grava e remove, pela API; o worker as le a cada chamada, e sem linha a escrita pergunta.
--
-- `operation` e a do catalogo do servico, ou `chosen_repository`: o repositorio escolhido em Configuracoes, que vale a linha
-- "Livre" do catalogo nele. `target` e o destino normalizado (no GitHub, `dono/repositorio` em minusculas).
-- `public_destination` e o que se sabia ao gravar (nulo: nao deu para saber). A tabela fica fora do SQL do agente
-- (`persistence/agent-sql/logical-schema.ts` e uma lista fechada).
CREATE TABLE external_write_permissions (
  user_id TEXT NOT NULL,
  service TEXT NOT NULL,
  operation TEXT NOT NULL,
  target TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  public_destination INTEGER CHECK (public_destination IN (0, 1)),
  PRIMARY KEY (user_id, service, operation, target)
);
