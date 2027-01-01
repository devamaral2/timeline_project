-- As geracoes que o worker pede a um modelo do computador da pessoa (ADR 0107). O pi roda no worker; a chamada ao modelo vira uma
-- linha aqui, a API a entrega ao app Candeia pelo long poll dele, e o que o `llama-server` responde volta em pedacos, na ordem de `seq`.
-- `request` e o corpo da chamada (a conversa inteira): a linha e os pedacos somem quando o worker acaba de ler. O que um worker que caiu
-- deixou (`read_at` parado) deixa de valer para o computador e sai na varredura.
CREATE TABLE machine_generations (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  user_id TEXT NOT NULL,
  machine_id TEXT NOT NULL CHECK (length(machine_id) = 36),
  model_id TEXT NOT NULL,
  request TEXT NOT NULL CHECK (json_valid(request)),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'running', 'done', 'failed')),
  -- O status HTTP do llama-server, assim que ele responde; e por que nao deu, quando `failed`.
  status INTEGER,
  failure TEXT,
  created_at TEXT NOT NULL,
  -- O ultimo sinal do worker que espera a resposta.
  read_at TEXT NOT NULL,
  -- O ultimo sinal do computador depois de pegar o pedido.
  seen_at TEXT
) STRICT;

CREATE INDEX machine_generations_queue ON machine_generations (user_id, machine_id, state, created_at);
CREATE INDEX machine_generations_read ON machine_generations (read_at);

CREATE TABLE machine_generation_chunks (
  generation_id TEXT NOT NULL REFERENCES machine_generations (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq >= 0),
  text TEXT NOT NULL,
  PRIMARY KEY (generation_id, seq)
) STRICT, WITHOUT ROWID;
