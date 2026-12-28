-- As APIs personalizadas (ADR 0098): um provedor de modelos de fora do catalogo do pi, com o endereco e os modelos que a pessoa
-- escreveu. A chave nao mora aqui: ela e a de `vault_keys` com o `name` igual ao `id` daqui. O `id` nunca volta a ser usado e o
-- `base_url` nao muda depois de criado, para uma chave salva so ir ao endereco para o qual foi salva. A tabela fica fora do SQL
-- do agente (`persistence/agent-sql/logical-schema.ts` e uma lista fechada).
--
-- Toma o lugar da tabela da 0042 ("Outros provedores"), que so conhecia um formato e nao guardava o que cada modelo aguenta: o que
-- havia nela segue com o mesmo `id`, e por isso com a mesma chave, no formato que ela supunha e com os numeros padrao do formulario.
CREATE TABLE custom_providers_new (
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

INSERT INTO custom_providers_new (id, user_id, name, base_url, api, auth_header, models, created_at, updated_at)
SELECT id, user_id, name, base_url, 'openai-completions', 1,
  (SELECT json_group_array(json_object('id', model.value ->> 'id', 'name', coalesce(model.value ->> 'name', model.value ->> 'id'),
      'reasoning', json('false'), 'images', json('false'), 'contextWindow', 128000, 'maxTokens', 16384))
    FROM json_each(custom_providers.models) AS model),
  created_at, updated_at
FROM custom_providers;

DROP TABLE custom_providers;
ALTER TABLE custom_providers_new RENAME TO custom_providers;

CREATE INDEX custom_providers_user_idx ON custom_providers (user_id);

CREATE TRIGGER custom_providers_base_url_fixed BEFORE UPDATE OF id, user_id, base_url ON custom_providers
WHEN NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.base_url <> OLD.base_url
BEGIN
  SELECT RAISE(ABORT, 'custom_providers: id, user_id and base_url never change');
END;
