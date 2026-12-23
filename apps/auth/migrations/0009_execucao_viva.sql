-- As execucoes cujo token por execucao o auth deixou de aceitar (ADR 0087). `revoked_exp` vazio e a execucao que acabou: nenhum
-- token dela entra. Preenchido e a que voltou a fila: nao entra o token que vence ate ali, e o da retomada entra. A linha sai
-- sozinha depois de `expires_at`, quando ja nao ha token dela no prazo. Sem chave estrangeira: o aviso nao falha por causa da conta.
CREATE TABLE revoked_runs (
  user_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  revoked_exp INTEGER,
  expires_at TIMESTAMP_TEXT NOT NULL,
  PRIMARY KEY (user_id, run_id)
);

UPDATE auth_schema_meta SET version = 18 WHERE singleton = true;
