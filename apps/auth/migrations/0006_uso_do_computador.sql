-- Quem usa o computador de cada pessoa agora (ADR 0064): uma execucao do agente (`run`) ou uma tela aberta (`screen`). Quem usa
-- renova o registro enquanto dura; quem sumir deixa o registro vencer sozinho. Sem uso vivo por `AGENT_BOX_SLEEP_AFTER_MINUTES`
-- desde `user_computers.used_at`, o computador pausa; o disco fica.
CREATE TABLE user_computer_leases (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  use_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('run', 'screen')),
  expires_at TIMESTAMP_TEXT NOT NULL,
  PRIMARY KEY (user_id, use_id)
);

-- A ultima vez em que o computador esteve em uso (ou ligou): de onde conta o prazo de sono. Vazio em quem ja estava ligado antes
-- desta migration: conta de `updated_at`.
ALTER TABLE user_computers ADD COLUMN used_at TIMESTAMP_TEXT;

UPDATE auth_schema_meta SET version = 15 WHERE singleton = true;
