-- As APIs personalizadas (ADR 0098): um provedor de modelos de fora do catalogo do pi, com o endereco e os modelos que a pessoa
-- escreveu. A chave nao mora aqui: ela e a de `vault_keys` com o `name` igual ao `id` daqui. O `id` nunca volta a ser usado e o
-- `base_url` nao muda depois de criado, para uma chave salva so ir ao endereco para o qual foi salva. A tabela fica fora do SQL
-- do agente (`persistence/agent-sql/logical-schema.ts` e uma lista fechada).
CREATE TABLE custom_providers (
  id TEXT PRIMARY KEY NOT NULL CHECK (id LIKE 'custom-%' AND length(id) <= 64),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  base_url TEXT NOT NULL CHECK (base_url LIKE 'https://%'),
  api TEXT NOT NULL CHECK (api IN ('openai-completions', 'openai-responses', 'anthropic-messages')),
  auth_header INTEGER NOT NULL CHECK (auth_header IN (0, 1)),
  models TEXT NOT NULL CHECK (json_valid(models) AND json_type(models) = 'array' AND json_array_length(models) BETWEEN 1 AND 50),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX custom_providers_user_idx ON custom_providers (user_id);

CREATE TRIGGER custom_providers_base_url_fixed BEFORE UPDATE OF id, user_id, base_url ON custom_providers
WHEN NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.base_url <> OLD.base_url
BEGIN
  SELECT RAISE(ABORT, 'custom_providers: id, user_id and base_url never change');
END;
