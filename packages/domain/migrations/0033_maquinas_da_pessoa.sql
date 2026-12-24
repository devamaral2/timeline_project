-- As maquinas da pessoa (spec #501, ticket #526): cada computador em que o app `candeia` roda, o que ele disse dos
-- programas de agente e quando deu o ultimo sinal. O id e do app (um UUID que ele gera e guarda) e so vale dentro da
-- pessoa: dois usuarios com o mesmo id sao duas linhas. Nao ha status guardado: ligado ou desligado se calcula, ao ler, de
-- `last_seen_at`. `programs` e a lista dita no relato (no maximo um por programa); o que mais a maquina disser (os modelos
-- dela, spec #524) entra em coluna nova. Nada aqui e credencial, e-mail da conta, plano, caminho nem usuario do sistema.
CREATE TABLE machines (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  system TEXT NOT NULL CHECK (system IN ('linux', 'macos', 'windows')),
  app_version TEXT NOT NULL CHECK (length(app_version) BETWEEN 1 AND 32),
  programs TEXT NOT NULL CHECK (json_valid(programs) AND json_type(programs) = 'array'),
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX machines_seen ON machines (user_id, last_seen_at DESC);
