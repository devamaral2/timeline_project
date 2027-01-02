-- "Nao coletar meus dados" no modelo padrao e no modelo de cada agente: so um provedor que nao coleta dados atende o pedido.
-- Desligado em quem ja escolheu, como era.
ALTER TABLE model_preferences ADD COLUMN default_no_data_collection INTEGER NOT NULL DEFAULT 0 CHECK (default_no_data_collection IN (0, 1));

ALTER TABLE person_agents ADD COLUMN model_no_data_collection INTEGER NOT NULL DEFAULT 0 CHECK (model_no_data_collection IN (0, 1));
