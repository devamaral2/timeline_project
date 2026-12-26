-- Vault (ADR 0066, #472): as chaves de IA e de servicos que cada pessoa guarda. O valor so existe cifrado para o par do
-- vault (`enc` e `ciphertext`, HPKE); em claro, so os 4 ultimos caracteres. A tabela fica fora do SQL do agente
-- (`persistence/agent-sql/logical-schema.ts` e uma lista fechada).
--
-- Cada pessoa tem, por nome, no maximo duas linhas: `current`, a chave que o servico ja aceitou (e a unica usada), e
-- `candidate`, a que foi salva depois e ainda nao a substituiu. O `id` e novo a cada gravacao: quem confere grava o
-- resultado pelo `id`, e uma chave apagada ou trocada no meio da conferencia fica como a pessoa a deixou.
--
-- A linha `candidate` em `checking` tambem e a fila da conferencia: o worker pega a que venceu (`next_check_at`), e
-- `next_check_at` nulo nela quer dizer que ele desistiu (o servico nao respondeu). Os nomes nao tem CHECK: a lista mora em
-- `@repo/contracts/vault` e cresce com os provedores do catalogo (spec #434).
CREATE TABLE vault_keys (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slot TEXT NOT NULL CHECK (slot IN ('current', 'candidate')),
  status TEXT NOT NULL CHECK (status IN ('checking', 'valid', 'rejected')),
  key_version INTEGER NOT NULL,
  enc BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  last_four TEXT CHECK (last_four IS NULL OR length(last_four) = 4),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_check_at TEXT,
  created_at TEXT NOT NULL,
  checked_at TEXT,
  CHECK ((slot = 'current' AND status IN ('valid', 'rejected')) OR (slot = 'candidate' AND status IN ('checking', 'rejected'))),
  CHECK (status = 'checking' OR next_check_at IS NULL)
);
CREATE UNIQUE INDEX vault_keys_user_name_slot_idx ON vault_keys (user_id, name, slot);
CREATE INDEX vault_keys_due_idx ON vault_keys (next_check_at) WHERE next_check_at IS NOT NULL;

-- Uma linha por gravacao aceita, so para o limite por pessoa por hora: apagar a chave nao zera a conta. As com mais de uma
-- hora saem na gravacao seguinte da mesma pessoa.
CREATE TABLE vault_saves (
  user_id TEXT NOT NULL,
  saved_at TEXT NOT NULL
);
CREATE INDEX vault_saves_user_idx ON vault_saves (user_id, saved_at);
