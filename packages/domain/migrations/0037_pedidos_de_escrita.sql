-- Os pedidos de aprovacao das escritas com a chave da pessoa (spec #569, ADR 0095). O worker grava o pedido com os parametros
-- exatos (nunca a chave), a sessao da pessoa decide pela API e o worker executa o aprovado, uma vez so.
--
-- `args` e o JSON que o worker manda, e `digest` o resumo dele com a pessoa, o servico e a ferramenta, conferido antes de sair.
-- `claim` e `lease_until` sao de quem esta executando: passado o prazo, o pedido vira `unknown` e nao volta a `approved`.
-- `run_id` e `thread_id` apontam o `agents.db`, sem chave estrangeira.
CREATE TABLE external_write_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  service TEXT NOT NULL,
  tool TEXT NOT NULL,
  operation TEXT NOT NULL,
  destination TEXT CHECK (destination IS NULL OR json_valid(destination)),
  allowable INTEGER NOT NULL CHECK (allowable IN (0, 1)),
  args TEXT NOT NULL CHECK (json_valid(args)),
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  card TEXT NOT NULL CHECK (json_valid(card)),
  origin TEXT NOT NULL CHECK (origin IN ('model', 'tool')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'executing', 'done', 'rejected', 'failed', 'unknown', 'expired')),
  detail TEXT,
  claim TEXT,
  lease_until TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  finished_at TEXT,
  UNIQUE (run_id, tool_call_id)
);

CREATE INDEX external_write_requests_by_run ON external_write_requests (user_id, run_id);
CREATE INDEX external_write_requests_by_thread ON external_write_requests (user_id, thread_id);
-- O worker pergunta por estes a cada rodada.
CREATE INDEX external_write_requests_open ON external_write_requests (status) WHERE status IN ('approved', 'executing');
