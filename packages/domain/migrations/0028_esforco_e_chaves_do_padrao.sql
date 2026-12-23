-- O padrao da pessoa passa a aceitar os sete niveis de esforco do pi e guarda as duas chaves do Claude local (Modo
-- rapido e Ultracode), desligadas em quem ja tinha um padrao (spec #509, #511).
CREATE TABLE model_preferences_new (
  user_id TEXT PRIMARY KEY NOT NULL,
  default_provider TEXT NOT NULL,
  default_model TEXT NOT NULL,
  default_effort TEXT NOT NULL CHECK (default_effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')),
  default_fast INTEGER NOT NULL DEFAULT 0 CHECK (default_fast IN (0, 1)),
  default_ultracode INTEGER NOT NULL DEFAULT 0 CHECK (default_ultracode IN (0, 1)),
  updated_at TEXT NOT NULL
);

INSERT INTO model_preferences_new (user_id, default_provider, default_model, default_effort, updated_at)
SELECT user_id, default_provider, default_model, default_effort, updated_at FROM model_preferences;

DROP TABLE model_preferences;

ALTER TABLE model_preferences_new RENAME TO model_preferences;
