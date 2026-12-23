-- De onde veio o conteudo (spec #534, #539, ADR 0082).
--
-- Execucao: 'model', e 'tool' a partir do momento em que ela le algo de fora (web, e-mail, MCP de terceiro) ou um registro que ja
-- era 'tool'. So sobe. A classe que vale e a dela ou a de um turno anterior da mesma conversa (quem le o historico o carrega).
ALTER TABLE agent_runs ADD COLUMN origin TEXT NOT NULL DEFAULT 'model' CHECK (origin IN ('model', 'tool'));

CREATE TRIGGER agent_runs_origin_only_rises BEFORE UPDATE OF origin ON agent_runs
WHEN OLD.origin = 'tool' AND NEW.origin IS NOT OLD.origin
BEGIN
  SELECT RAISE(ABORT, 'the origin of a run only rises');
END;

-- Evento: a classe da execucao no instante em que ele foi gravado. Nunca muda.
ALTER TABLE agent_run_events ADD COLUMN origin TEXT NOT NULL DEFAULT 'model' CHECK (origin IN ('model', 'tool'));

DROP TRIGGER agent_run_events_append_only;

CREATE TRIGGER agent_run_events_append_only BEFORE UPDATE ON agent_run_events
WHEN OLD.type NOT IN ('message', 'compaction')
  OR NEW.run_id IS NOT OLD.run_id OR NEW.seq IS NOT OLD.seq OR NEW.type IS NOT OLD.type OR NEW.created_at IS NOT OLD.created_at
  OR NEW.origin IS NOT OLD.origin
  OR NOT EXISTS (
    SELECT 1 FROM agent_runs
    WHERE id = OLD.run_id AND status IN ('succeeded', 'failed', 'cancelled') AND finished_at IS NOT NULL AND outside_content_removed_at IS NULL
  )
BEGIN
  SELECT RAISE(ABORT, 'agent_run_events is append-only');
END;

-- Tarefa agendada: de onde veio a instrucao. A que um agente criou recebe 'model'; a da pessoa, 'person'.
ALTER TABLE agent_schedules ADD COLUMN origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'model', 'tool'));

UPDATE agent_schedules SET origin = 'model'
  WHERE json_extract(meta, '$.createdByRunId') IS NOT NULL OR json_extract(meta, '$.createdFrom') IS NOT NULL;
