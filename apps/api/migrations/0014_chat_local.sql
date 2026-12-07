-- O chat local (ADR 0032, spec #282, ticket #284): a conversa com o Claude Code da maquina da pessoa e uma tarefa `chat`
-- de rota `local`, relatada pelo desktop. A identidade da conversa e a que o Claude Code deu a sessao (`session_id`) e vale
-- por usuario; a tarefa `chat` e o id publico dela. Nao ha CHECK novo em `tasks`: o tipo `chat` ja existe, a rota
-- (`data.mode = 'local'`) e o id da sessao ficam em `tasks.data`, como as outras rotas. `updated_at` e o sinal de vida:
-- todo relato o renova, e o turno aberto sem relato por `LOCAL_CHAT_STALE_AFTER_MS` e fechado como `interrupted`.
-- Apagar a tarefa apaga a ligacao.
CREATE TABLE local_chats (
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, session_id)
);

CREATE INDEX local_chats_updated_idx ON local_chats (updated_at);
