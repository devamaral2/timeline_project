-- Salvos (ADR 0048): o artefato que a pessoa guarda para ver depois, na lista de Artefatos. `bookmarked_at` e o instante
-- em que ela o salvou; nulo e o artefato que nao esta em Salvos. A lista Salvos ordena por ele, do mais recente para o mais
-- antigo, e tirar o artefato de Salvos volta a coluna a nulo. Salvar e tirar nao mexem em `revision` nem em `updated_at`:
-- nao e edicao do conteudo, e a lista por tipo nao pode mudar de ordem por causa dele. O artefato global nao e de ninguem
-- e nao se salva.
--
-- `ADD COLUMN` basta: nao mexe em nenhum CHECK. Quem reconstruir `artifacts` depois (como a 0018) tem de levar a coluna e
-- o indice daqui.
ALTER TABLE artifacts ADD COLUMN bookmarked_at TEXT
  CHECK (bookmarked_at IS NULL OR user_id IS NOT NULL);
CREATE INDEX artifacts_user_bookmarked_idx ON artifacts (user_id, bookmarked_at DESC, id DESC)
  WHERE bookmarked_at IS NOT NULL AND deleted_at IS NULL AND NOT derived;
