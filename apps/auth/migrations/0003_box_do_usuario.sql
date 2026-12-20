-- O box de cada usuario (ADR 0057): todo usuario que nasce no auth ganha um pedido de box, gravado na mesma transacao do INSERT
-- em `users` por um gatilho, para nenhum caminho de criacao (convite, bootstrap do admin, `create-admin`, copia do Postgres) ficar
-- de fora. Uma mudanca de status do usuario reabre o pedido: suspenso ou desativado, o box pausa; de volta, o box volta. O
-- despachante do auth (`features/user-box`) entrega cada pedido ao apps/box-controller, com o estado que o status pede, e marca
-- `delivered_at`; um pedido que falhou fica pendente e volta na proxima rodada. Na subida do auth todos os pedidos reabrem, e o
-- usuario sem box ganha um. O controlador aplica o box idempotente, entao entregar duas vezes nao faz mal.
CREATE TABLE user_box_requests (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  requested_at TIMESTAMP_TEXT NOT NULL,
  delivered_at TIMESTAMP_TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMP_TEXT,
  last_error TEXT
);
CREATE INDEX user_box_requests_pending_idx ON user_box_requests (delivered_at, requested_at);

CREATE TRIGGER users_request_box AFTER INSERT ON users
BEGIN
  INSERT OR IGNORE INTO user_box_requests (user_id, requested_at) VALUES (NEW.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER users_status_changes_box AFTER UPDATE OF status ON users WHEN NEW.status IS NOT OLD.status
BEGIN
  INSERT OR IGNORE INTO user_box_requests (user_id, requested_at) VALUES (NEW.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  UPDATE user_box_requests SET delivered_at = NULL, last_attempt_at = NULL WHERE user_id = NEW.id;
END;

-- Os usuarios que ja existem tambem ganham o box.
INSERT OR IGNORE INTO user_box_requests (user_id, requested_at) SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM users;

UPDATE auth_schema_meta SET version = 12 WHERE singleton = true;
