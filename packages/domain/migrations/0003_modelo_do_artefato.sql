-- A IA que escreveu o artefato: `{"provider","model"}`. Nulo no que uma pessoa fez e no que veio antes desta coluna.
ALTER TABLE artifacts ADD COLUMN model TEXT CHECK (model IS NULL OR (json_valid(model) AND json_type(model) = 'object'));
