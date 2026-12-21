-- O retrato do catalogo de provedores do pi (spec #434, #478): o worker publica ao subir, a API le. A API nao carrega o pi
-- (ADR 0039). Uma linha so, com o JSON inteiro: e lido e trocado sempre de uma vez.
CREATE TABLE provider_catalog (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  providers TEXT NOT NULL,
  published_at TEXT NOT NULL
);
