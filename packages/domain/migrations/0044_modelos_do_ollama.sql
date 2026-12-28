-- Os modelos que nao estao na lista de sugeridos e o apagar de longe (ADR 0100). O pedido de baixar passa a levar em `model` o que
-- baixar (nome, tamanho, sha256 e de onde), porque o computador pode nao conhecer o modelo; os outros pedidos o deixam vazio. O id de
-- um modelo do Ollama (`ollama~dono~nome~versao`) e maior que o dos sugeridos. O SQLite nao altera CHECK: as duas tabelas sao refeitas.
CREATE TABLE machine_model_requests_new (
  user_id TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  model_id TEXT NOT NULL CHECK (length(model_id) BETWEEN 1 AND 120),
  id INTEGER NOT NULL CHECK (id >= 1),
  action TEXT NOT NULL CHECK (action IN ('download', 'stop', 'delete')),
  model TEXT CHECK (model IS NULL OR (json_valid(model) AND json_type(model) = 'object')),
  requested_at TEXT NOT NULL,
  PRIMARY KEY (user_id, machine_id, model_id),
  CHECK ((action = 'download') = (model IS NOT NULL)),
  FOREIGN KEY (user_id, machine_id) REFERENCES machines (user_id, id) ON DELETE CASCADE
);
-- Um pedido de baixar anterior nao diz o arquivo: ele sai, e quem ainda quiser pede de novo.
INSERT INTO machine_model_requests_new (user_id, machine_id, model_id, id, action, requested_at)
  SELECT user_id, machine_id, model_id, id, action, requested_at FROM machine_model_requests WHERE action <> 'download';
DROP TABLE machine_model_requests;
ALTER TABLE machine_model_requests_new RENAME TO machine_model_requests;
CREATE INDEX machine_model_requests_order ON machine_model_requests (user_id, machine_id, id);

CREATE TABLE machine_orders_new (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('turn', 'stop')),
  turn_id TEXT NOT NULL CHECK (length(turn_id) = 36),
  session_id TEXT NOT NULL CHECK (length(session_id) BETWEEN 1 AND 128),
  conversation_id TEXT NOT NULL CHECK (length(conversation_id) BETWEEN 1 AND 128),
  model_id TEXT CHECK (model_id IS NULL OR length(model_id) BETWEEN 1 AND 120),
  project_id TEXT CHECK (project_id IS NULL OR length(project_id) BETWEEN 1 AND 128),
  message TEXT CHECK (message IS NULL OR length(message) <= 20000),
  resume INTEGER NOT NULL DEFAULT 0 CHECK (resume IN (0, 1)),
  request_hash TEXT CHECK (request_hash IS NULL OR length(request_hash) = 64),
  state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'cancelled', 'expired')),
  created_at TEXT NOT NULL,
  settled_at TEXT,
  UNIQUE (user_id, kind, turn_id),
  FOREIGN KEY (user_id, machine_id) REFERENCES machines (user_id, id) ON DELETE CASCADE
);
INSERT INTO machine_orders_new
  SELECT seq, user_id, machine_id, kind, turn_id, session_id, conversation_id, model_id, project_id, message, resume, request_hash, state,
    created_at, settled_at
  FROM machine_orders;
-- O numero da ordem nunca volta atras, nem com a tabela vazia: o app do computador guarda os que ja tratou.
DELETE FROM sqlite_sequence WHERE name = 'machine_orders_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'machine_orders_new', seq FROM sqlite_sequence WHERE name = 'machine_orders';
DROP TABLE machine_orders;
ALTER TABLE machine_orders_new RENAME TO machine_orders;
CREATE INDEX machine_orders_queue ON machine_orders (user_id, machine_id, state, seq);
CREATE INDEX machine_orders_age ON machine_orders (created_at);
