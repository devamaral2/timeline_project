-- O estado do servico que a aprovacao prende (spec #569, ADR 0095): o commit e a branch de destino do pull request, ou o commit
-- da referencia de um workflow, em JSON. O worker confere antes de executar e nao manda se mudou. O `digest` o cobre quando ele
-- existe. Nulo: a acao nao depende de estado, ou o pedido e de antes desta migration, e entao o que depende nao sai.
ALTER TABLE external_write_requests ADD COLUMN pinned TEXT CHECK (pinned IS NULL OR json_valid(pinned));
