-- O estado do computador de cada pessoa (ADR 0064): dormindo (`paused`), esperando vaga (`waiting`), ligando (`waking`), ligado
-- (`running`) ou desligando (`pausing`). O auth conta por aqui quantos estao ligados: `waking`, `running` e `pausing` ocupam vaga.
-- `user_box_requests` (0003) continua sendo a fila do "garantir que existe"; a linha dela some com o usuario. Esta NAO referencia
-- `users`: ela sobrevive ao usuario apagado, com o pedido de exclusao, ate o controlador confirmar que o computador e o volume
-- sumiram.
CREATE TABLE user_computers (
  user_id TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL DEFAULT 'paused' CHECK (state IN ('paused', 'waiting', 'waking', 'running', 'pausing')),
  -- A ordem de chegada de quem quer acordar; vazio quando ninguem quer.
  wanted_seq INTEGER,
  -- Por que ainda nao ligou: o maximo foi atingido, ou a ultima tentativa falhou.
  reason TEXT CHECK (reason IN ('limit', 'start_failed')),
  -- O endereco que o controlador respondeu.
  address TEXT,
  -- Antes desta hora um acordar que falhou nao volta.
  retry_at TIMESTAMP_TEXT,
  deletion_requested_at TIMESTAMP_TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  -- Quando uma pausa ou uma exclusao falhou, para esperar antes de repetir.
  failed_at TIMESTAMP_TEXT,
  last_error TEXT,
  updated_at TIMESTAMP_TEXT NOT NULL
);
CREATE INDEX user_computers_state_idx ON user_computers (state, wanted_seq);

CREATE TRIGGER users_create_computer AFTER INSERT ON users
BEGIN
  INSERT OR IGNORE INTO user_computers (user_id, updated_at) VALUES (NEW.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

-- Suspensa ou desativada: sai da fila e, se ocupa vaga, desliga. De volta a ativa nada acorda sozinho.
CREATE TRIGGER users_block_computer AFTER UPDATE OF status ON users WHEN NEW.status IN ('suspended', 'disabled') AND NEW.status IS NOT OLD.status
BEGIN
  UPDATE user_computers
     SET state = CASE state WHEN 'waiting' THEN 'paused' WHEN 'waking' THEN 'pausing' WHEN 'running' THEN 'pausing' ELSE state END,
         wanted_seq = NULL, reason = NULL, retry_at = NULL, failed_at = NULL
   WHERE user_id = NEW.id;
END;

-- O pedido de exclusao nasce na mesma transacao do DELETE, para nenhuma queda deixar o computador para tras.
CREATE TRIGGER users_delete_computer AFTER DELETE ON users
BEGIN
  INSERT INTO user_computers (user_id, deletion_requested_at, updated_at)
  VALUES (OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (user_id) DO UPDATE SET deletion_requested_at = excluded.deletion_requested_at, wanted_seq = NULL, reason = NULL, retry_at = NULL, failed_at = NULL;
END;

INSERT OR IGNORE INTO user_computers (user_id, updated_at) SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM users;

UPDATE auth_schema_meta SET version = 13 WHERE singleton = true;
