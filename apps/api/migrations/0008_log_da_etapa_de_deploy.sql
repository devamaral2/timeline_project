-- O log de cada etapa da execucao de deploy (ADR 0031, ticket #253). O relator manda pedaços do arquivo de log por
-- deslocamento em bytes DO ARQUIVO: `received` e quantos bytes do arquivo a API ja tem (a API so anexa no deslocamento
-- igual a ele), e e tambem o que o instantaneo final declara em `logBytes`. O texto guardado e o que saiu do computador,
-- ja sem os segredos, entao o tamanho dele nao e o do arquivo: cada pedaço guarda os dois, e a hora em que chegou.
-- Os tetos (1 MiB por etapa, 8 MiB por execucao) apagam pedaços do meio e marcam `cut`; `received` segue contando tudo.
-- Apagar a execucao (ou a tarefa de deploy) apaga os logs dela.
CREATE TABLE deploy_step_logs (
  user_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  received INTEGER NOT NULL DEFAULT 0 CHECK (received >= 0),
  cut INTEGER NOT NULL DEFAULT 0 CHECK (cut IN (0, 1)),
  PRIMARY KEY (user_id, run_id, step_id),
  FOREIGN KEY (user_id, run_id) REFERENCES deploy_runs (user_id, run_id) ON DELETE CASCADE
);

CREATE TABLE deploy_log_chunks (
  user_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  disk_offset INTEGER NOT NULL CHECK (disk_offset >= 0),
  disk_bytes INTEGER NOT NULL CHECK (disk_bytes > 0),
  text TEXT NOT NULL,
  text_bytes INTEGER NOT NULL CHECK (text_bytes >= 0),
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, run_id, step_id, disk_offset),
  FOREIGN KEY (user_id, run_id, step_id) REFERENCES deploy_step_logs (user_id, run_id, step_id) ON DELETE CASCADE
);
