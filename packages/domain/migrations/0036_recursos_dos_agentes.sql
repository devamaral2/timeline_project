-- O que cada agente da pessoa pode usar dentro do nivel de acesso, e os programas que o terminal dele roda (ADR 0095). NULL e tudo
-- o que o nivel oferece (ou qualquer programa); uma lista e so o que esta nela. Quem trabalha por tras nao tem nenhum dos dois.
ALTER TABLE person_agents ADD COLUMN features TEXT
  CHECK (features IS NULL OR (kind = 'receiver' AND json_valid(features) AND json_type(features) = 'array'));
ALTER TABLE person_agents ADD COLUMN programs TEXT
  CHECK (programs IS NULL OR (kind = 'receiver' AND json_valid(programs) AND json_type(programs) = 'array'));
