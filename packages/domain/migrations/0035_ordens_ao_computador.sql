-- As ordens que a pessoa da, de longe, ao app do computador (spec #524, ADR 0093): rodar um turno de conversa com um modelo
-- local e parar o turno que o computador aceitou. A API nunca fala com o computador por conta propria: guarda a ordem aqui e o app
-- a le por long poll, aceita (um "sim" que a API da uma vez so) e so entao executa.
--
-- `seq` e o numero da ordem, que o app confirma ao aceitar. `turn_id` e o UUID que o cliente sorteou: a chave de idempotencia
-- (o mesmo envio feito duas vezes e a mesma linha) e o `turn.id` do relato da conversa. A linha do turno fica depois do fim,
-- com o estado, para um reenvio do mesmo id nunca rodar o turno duas vezes; so a mensagem, que ja esta na conversa, sai da linha
-- quando a ordem deixa de ser `pending`. Linhas com mais de sete dias saem ao entrar uma nova (sem varredor).
CREATE TABLE machine_orders (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('turn', 'stop')),
  turn_id TEXT NOT NULL CHECK (length(turn_id) = 36),
  -- O id da sessao no computador (o `LocalChatStore` do app) e o da conversa na API (a tarefa `chat` que o web abre).
  session_id TEXT NOT NULL CHECK (length(session_id) BETWEEN 1 AND 128),
  conversation_id TEXT NOT NULL CHECK (length(conversation_id) BETWEEN 1 AND 128),
  model_id TEXT CHECK (model_id IS NULL OR length(model_id) BETWEEN 1 AND 40),
  project_id TEXT CHECK (project_id IS NULL OR length(project_id) BETWEEN 1 AND 128),
  message TEXT CHECK (message IS NULL OR length(message) <= 20000),
  resume INTEGER NOT NULL DEFAULT 0 CHECK (resume IN (0, 1)),
  -- O que o envio dizia (computador, modelo, projeto, conversa e mensagem): o mesmo id com outro conteudo e recusado.
  request_hash TEXT CHECK (request_hash IS NULL OR length(request_hash) = 64),
  state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'cancelled', 'expired')),
  created_at TEXT NOT NULL,
  settled_at TEXT,
  UNIQUE (user_id, kind, turn_id),
  FOREIGN KEY (user_id, machine_id) REFERENCES machines (user_id, id) ON DELETE CASCADE
);

CREATE INDEX machine_orders_queue ON machine_orders (user_id, machine_id, state, seq);
CREATE INDEX machine_orders_age ON machine_orders (created_at);
