-- A caixa dos pedidos ao Composio (spec #435, #476). A API so cifra o vault, entao quem chama o Composio com a chave da pessoa e o
-- worker: a API grava o pedido, o worker o atende e grava a resposta, e a API a le e apaga a linha. Nenhuma linha guarda chave.
-- Fica fora de `agent_runs`: abrir Conexoes nao pode criar execucao nem thread.
CREATE TABLE composio_requests (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  request TEXT NOT NULL CHECK (json_valid(request)),
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'done')),
  response TEXT CHECK (response IS NULL OR json_valid(response)),
  created_at TEXT NOT NULL
);
CREATE INDEX composio_requests_status ON composio_requests (status, created_at);
