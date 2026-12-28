-- Os provedores de modelos que a pessoa acrescenta com o endereco dela (ADR 0098). A chave nao mora aqui: e a linha de
-- `vault_keys` com o `id` como nome. `base_url` nao muda depois de gravado, para a chave nunca ir a outro endereco. `models` e
-- a lista `[{ id, name }]`, com pelo menos um. A tabela fica fora do SQL do agente (`persistence/agent-sql/logical-schema.ts`).
CREATE TABLE custom_providers (
  id TEXT PRIMARY KEY NOT NULL CHECK (id GLOB 'custom-*'),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  base_url TEXT NOT NULL CHECK (base_url GLOB 'https://*'),
  models TEXT NOT NULL CHECK (json_valid(models) AND json_type(models) = 'array' AND json_array_length(models) > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX custom_providers_name_unique ON custom_providers (user_id, name COLLATE NOCASE);
