-- A retencao do conteudo de fora (spec #534, #540): quando a varredura tirou do registro desta execucao o que veio de fora (e-mail,
-- web, MCP externo). Vazio: ainda nao passou por ela.
ALTER TABLE agent_runs ADD COLUMN outside_content_removed_at TEXT;

-- O log segue so crescendo, com uma excecao, a da retencao: a carga de uma mensagem ou de um resumo de compactacao de uma execucao
-- encerrada que a varredura ainda nao marcou. O resto da linha nunca muda, e numa execucao aberta nada muda.
DROP TRIGGER agent_run_events_append_only;

CREATE TRIGGER agent_run_events_append_only BEFORE UPDATE ON agent_run_events
WHEN OLD.type NOT IN ('message', 'compaction')
  OR NEW.run_id IS NOT OLD.run_id OR NEW.seq IS NOT OLD.seq OR NEW.type IS NOT OLD.type OR NEW.created_at IS NOT OLD.created_at
  OR NOT EXISTS (
    SELECT 1 FROM agent_runs
    WHERE id = OLD.run_id AND status IN ('succeeded', 'failed', 'cancelled') AND finished_at IS NOT NULL AND outside_content_removed_at IS NULL
  )
BEGIN
  SELECT RAISE(ABORT, 'agent_run_events is append-only');
END;
