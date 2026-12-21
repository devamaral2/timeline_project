-- O modelo padrao da pessoa (spec #434, #479): provedor, modelo e esforco que toda chamada usa quando a conversa nao
-- escolheu outro. O id do provedor e o nome da chave dele no vault. A linha nasce na primeira chave de provedor
-- ligada (o modelo padrao daquele provedor) ou quando a pessoa escolhe, e nao some ao apagar a chave: sem chave, a
-- execucao falha com o erro proprio e nao troca de provedor sozinha. O modelo do roteador (#481) entra nas colunas
-- proprias numa migration seguinte.
CREATE TABLE model_preferences (
  user_id TEXT PRIMARY KEY NOT NULL,
  default_provider TEXT NOT NULL,
  default_model TEXT NOT NULL,
  default_effort TEXT NOT NULL CHECK (default_effort IN ('low', 'medium', 'high', 'max')),
  updated_at TEXT NOT NULL
);
