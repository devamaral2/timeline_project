-- O modelo do roteador da pessoa (spec #434, #481), usado no lugar do modelo do app no roteador e no caminho rapido do
-- banco. Tabela propria: a escolha existe sem um modelo padrao e nao some quando ele e apagado. Sem linha, vale o do app.
CREATE TABLE router_model_preferences (
  user_id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
