-- Os agentes da pessoa (spec #509, ticket #510). `origin` diz qual dos prontos a linha e: o pronto removido fica com
-- `removed_at` (nunca renasce sozinho), e o agente criado pela pessoa e apagado de vez. O nome e unico entre os nao
-- removidos pela chave sem caixa, acento nem espacos das pontas (`name_key`), que o dominio calcula. Sem modelo, o agente
-- segue a conversa; os niveis de esforco sao os do pi.
CREATE TABLE person_agents (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('receiver', 'checker', 'helper')),
  origin TEXT CHECK (origin IN ('programmer', 'researcher', 'reviewer', 'checker', 'helper')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 30),
  name_key TEXT NOT NULL,
  icon TEXT NOT NULL,
  when_to_use TEXT NOT NULL,
  how_to_work TEXT NOT NULL,
  access TEXT CHECK (access IN ('organizador', 'researcher', 'coder')),
  model_provider TEXT,
  model_id TEXT,
  model_effort TEXT CHECK (model_effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')),
  model_fast INTEGER NOT NULL DEFAULT 0 CHECK (model_fast IN (0, 1)),
  model_ultracode INTEGER NOT NULL DEFAULT 0 CHECK (model_ultracode IN (0, 1)),
  position INTEGER NOT NULL,
  removed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((kind = 'receiver') = (access IS NOT NULL)),
  CHECK ((model_provider IS NULL) = (model_id IS NULL) AND (model_provider IS NULL) = (model_effort IS NULL)),
  CHECK (model_provider IS NOT NULL OR (model_fast = 0 AND model_ultracode = 0))
);

-- Conta tambem as removidas: e o que impede um pronto de nascer duas vezes.
CREATE UNIQUE INDEX person_agents_origin_unique ON person_agents (user_id, origin);
CREATE UNIQUE INDEX person_agents_name_unique ON person_agents (user_id, name_key) WHERE removed_at IS NULL;
