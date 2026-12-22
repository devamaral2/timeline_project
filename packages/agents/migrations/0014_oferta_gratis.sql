-- A oferta do uso gratis (ADR 0071): o worker, que le FREE_MODEL e FREE_REQUEST_LIMIT do ambiente dele, grava aqui o modelo e o limite
-- ao subir, e a API os le daqui. Uma linha so; sem linha, nao ha uso gratis (o worker apaga a linha quando a oferta esta desligada).
CREATE TABLE free_offer (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  model TEXT NOT NULL CHECK (model <> ''),
  request_limit INTEGER NOT NULL CHECK (request_limit > 0),
  published_at TEXT NOT NULL
);
