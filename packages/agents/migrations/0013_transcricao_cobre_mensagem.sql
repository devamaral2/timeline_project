-- A transcricao que toma a vaga no lugar da mensagem que e so o link (spec #436, ADR 0068) guarda qual mensagem cobriu: se ela
-- acaba sem documento e devolve a vaga, a mensagem, cujo turno rodou na chave do app, volta a contar.
ALTER TABLE agent_usage ADD COLUMN covers TEXT;
