-- A continuacao da conversa depois da decisao (spec #569, ADR 0095). O worker abre uma execucao quando todos os pedidos de um
-- turno terminam e marca `continued_at`; a execucao nasce com uma identidade tirada da do turno, no `agents.db`, entao a queda
-- entre abrir e marcar nao abre outra. O que ja tinha terminado antes desta migration nao e continuado.
ALTER TABLE external_write_requests ADD COLUMN continued_at TEXT;
UPDATE external_write_requests SET continued_at = finished_at WHERE status NOT IN ('pending', 'approved', 'executing');

CREATE INDEX external_write_requests_to_continue ON external_write_requests (user_id, run_id) WHERE continued_at IS NULL;
