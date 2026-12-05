-- A retencao do log de deploy (ADR 0031, ticket #255): 30 dias depois do fim da execucao o texto dos logs e apagado
-- (`deploy_log_chunks`), e a execucao guarda a hora em que isso aconteceu. A tarefa, as sessoes, as etapas, os tempos e
-- `deploy_step_logs.received` (o tamanho que a API recebeu) ficam: a tela diz "Log removido" nas etapas que tinham texto.
ALTER TABLE deploy_runs ADD COLUMN logs_removed_at TEXT;
