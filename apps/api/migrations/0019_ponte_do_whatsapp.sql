-- A ponte do WhatsApp (ADR 0038, spec #321, ticket #332): uma conexao Baileys so de leitura, dentro da API, uma por
-- ambiente. Nada aqui tem `user_id`: o banco e o do ambiente e a ponte e a do dono dele (`AGENT_OWNER_USER_ID`); quem
-- le as conversas confere o dono. Nenhuma tabela entra no esquema que o agente consulta (`query_entities`).

-- A sessao pareada da Baileys (credenciais e chaves do Signal), uma linha por chave, em JSON com o replacer da propria
-- Baileys (`BufferJSON`). E segredo: quem tem estas linhas fala como o aparelho do dono. Fica no volume da API, o mesmo
-- do backup. `creds` e a linha das credenciais; as chaves tem o formato `<tipo>:<id>`.
CREATE TABLE whatsapp_auth (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE whatsapp_chats (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  last_message_at TEXT NOT NULL
);

CREATE INDEX whatsapp_chats_last_idx ON whatsapp_chats (last_message_at DESC);

-- So o texto (midia sem legenda vira uma marca como `[imagem]`), guardado por poucos dias (`WHATSAPP_RETENTION_DAYS`,
-- 7 por padrao) e apagado pela propria ponte. Sem midia, sem binario.
CREATE TABLE whatsapp_messages (
  chat_id TEXT NOT NULL REFERENCES whatsapp_chats (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  from_me INTEGER NOT NULL CHECK (from_me IN (0, 1)),
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  PRIMARY KEY (chat_id, id)
) WITHOUT ROWID;

CREATE INDEX whatsapp_messages_chat_sent_idx ON whatsapp_messages (chat_id, sent_at);
CREATE INDEX whatsapp_messages_sent_idx ON whatsapp_messages (sent_at);

-- Uma linha so (`id = 1`): quem tem a vez de manter a conexao deste ambiente e se o aviso da queda em curso ja foi dado.
-- A vez vence sozinha (`lease_expires_at`), para um processo morto nao a prender.
CREATE TABLE whatsapp_bridge (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  lease_holder TEXT,
  lease_expires_at TEXT,
  alert_open INTEGER NOT NULL DEFAULT 0 CHECK (alert_open IN (0, 1))
);

INSERT INTO whatsapp_bridge (id) VALUES (1);
