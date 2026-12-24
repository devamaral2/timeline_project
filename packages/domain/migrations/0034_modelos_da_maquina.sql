-- Os modelos que a maquina da pessoa roda sozinha e o que se pede a ela de longe (spec #524, ticket #532, ADR 0090).
-- `models` e a lista dita no ultimo relato do app, com o estado de cada modelo (o catalogo mora so no app; aqui nao ha nome fixo).
-- `request_seq` e o contador dos pedidos de longe desta maquina: cada pedido novo leva o proximo numero, que o app confirma no
-- relato seguinte (`handledRequestId`). Nunca volta atras, nem quando a pessoa pede de novo o mesmo modelo.
ALTER TABLE machines ADD COLUMN models TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(models) AND json_type(models) = 'array');
ALTER TABLE machines ADD COLUMN request_seq INTEGER NOT NULL DEFAULT 0 CHECK (request_seq >= 0);

-- Um desejo gravado por modelo: pedir baixar e depois parar troca a linha (vale o ultimo, com numero novo). A linha sai quando o
-- app confirma o numero, quando vence, quando o modelo sai do relato ou quando a maquina e removida. So baixar e parar: nada de
-- instalar programa, apagar nem escolher arquivo, e o pedido leva so o id do modelo que o proprio app relatou.
CREATE TABLE machine_model_requests (
  user_id TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  model_id TEXT NOT NULL CHECK (length(model_id) BETWEEN 1 AND 40),
  id INTEGER NOT NULL CHECK (id >= 1),
  action TEXT NOT NULL CHECK (action IN ('download', 'stop')),
  requested_at TEXT NOT NULL,
  PRIMARY KEY (user_id, machine_id, model_id),
  FOREIGN KEY (user_id, machine_id) REFERENCES machines (user_id, id) ON DELETE CASCADE
);

CREATE INDEX machine_model_requests_order ON machine_model_requests (user_id, machine_id, id);
