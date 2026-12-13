-- A marca em uso passa a ficar gravada em cada projeto (ADR 0034): o glifo (obrigatorio, do catalogo), se a pessoa o
-- escolheu, e o matiz (vazio quando neutro). As listas fixas de glifos e cores saem do CHECK e viram chaves
-- estrangeiras. O SQLite nao altera CHECK nem acrescenta coluna obrigatoria sem padrao, entao a tabela e reconstruida
-- (as chaves estrangeiras ficam desligadas no runner e o DROP nao apaga as linhas filhas) e os dois indices unicos de
-- `projects` voltam junto com ela.
CREATE TABLE projects_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  personal INTEGER NOT NULL DEFAULT 0 CHECK (personal IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  -- Sem padrao: um caminho de criacao que esqueca a marca falha em vez de gravar um projeto sem ela.
  glyph TEXT NOT NULL REFERENCES project_glyphs (id),
  glyph_chosen INTEGER NOT NULL DEFAULT 0 CHECK (glyph_chosen IN (0, 1)),
  hue INTEGER CHECK (hue IS NULL OR hue BETWEEN 0 AND 359),
  -- So a cor escolhida; vazia quer dizer automatica.
  color TEXT REFERENCES project_colors (id),
  CONSTRAINT projects_name_shape CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 60),
  CONSTRAINT projects_personal_name CHECK (NOT personal OR name = 'diario')
);

-- O preenchimento da a mesma marca que os apps desenhavam, entao repete os dois hashes deles, que andam pelas unidades
-- UTF-16 do nome: DJB2 (5381, x33) para o glifo e o das tags (0, x31) para o matiz, ambos em 32 bits sem sinal. O
-- SQLite entrega o ponto de codigo, entao o que passa de U+FFFF entra como o par de substitutos: o alto no passo do
-- caractere e o baixo, guardado em `low`, no passo seguinte.
WITH RECURSIVE hashes (id, rest, low, glyph_hash, hue_hash) AS (
  SELECT id, name, NULL, 5381, 0 FROM projects
  UNION ALL
  SELECT
    id,
    CASE WHEN low IS NULL THEN substr(rest, 2) ELSE rest END,
    CASE WHEN low IS NULL AND unicode(rest) > 65535 THEN 56320 + ((unicode(rest) - 65536) & 1023) END,
    (glyph_hash * 33 + coalesce(low, CASE WHEN unicode(rest) > 65535 THEN 55296 + ((unicode(rest) - 65536) >> 10) ELSE unicode(rest) END)) & 4294967295,
    (hue_hash * 31 + coalesce(low, CASE WHEN unicode(rest) > 65535 THEN 55296 + ((unicode(rest) - 65536) >> 10) ELSE unicode(rest) END)) & 4294967295
  FROM hashes
  WHERE low IS NOT NULL OR rest <> ''
)
INSERT INTO projects_new (id, user_id, name, personal, created_at, updated_at, description, glyph, glyph_chosen, hue, color)
SELECT
  p.id, p.user_id, p.name, p.personal, p.created_at, p.updated_at, p.description,
  coalesce(p.glyph, CASE WHEN p.personal THEN 'wave' ELSE automatic.id END),
  p.glyph IS NOT NULL,
  -- A cor escolhida manda, mesmo a neutra (matiz vazio); sem ela, o `diario` e neutro e os demais seguem o nome.
  CASE WHEN p.color IS NOT NULL THEN chosen.hue WHEN p.personal THEN NULL ELSE h.hue_hash % 360 END,
  p.color
FROM projects p
JOIN hashes h ON h.id = p.id AND h.rest = '' AND h.low IS NULL
-- O sorteio automatico tem 15 glifos, em `auto_position` de 0 a 14.
LEFT JOIN project_glyphs automatic ON automatic.auto_position = h.glyph_hash % 15
LEFT JOIN project_colors chosen ON chosen.id = p.color;

DROP TABLE projects;
ALTER TABLE projects_new RENAME TO projects;

CREATE UNIQUE INDEX projects_user_name_unique ON projects (user_id, lower(name));
CREATE UNIQUE INDEX projects_user_personal_unique ON projects (user_id) WHERE personal;
