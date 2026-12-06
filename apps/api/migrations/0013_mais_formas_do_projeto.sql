-- Amplia a lista de glifos predefinidos em `projects.glyph` para os 174 glifos de `@repo/theme`, com as 30 formas
-- geometricas novas (hexagono, retangulo, quadrado arredondado, paralelas, angulo, soma em caixa, menos, igual,
-- porcentagem, cerquilha, infinito, cone, elipse, capsula, losango com eixos, quadrados concentricos, tres colunas,
-- escada, forma T, forma U, estrela de seis pontas, triangulos invertido e lateral, meio quadrado, esfera, colchetes,
-- setas para cima, para a direita e diagonal, e xadrez). O SQLite nao altera CHECK, entao a tabela e reconstruida (as
-- chaves estrangeiras ficam desligadas no runner e o DROP nao apaga as linhas filhas) e os dois indices unicos de
-- `projects` voltam junto com ela.
CREATE TABLE projects_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  personal INTEGER NOT NULL DEFAULT 0 CHECK (personal IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  glyph TEXT CHECK (
    glyph IS NULL OR glyph IN (
      'knot', 'tile', 'diamond', 'benzene', 'grid', 'branch', 'wave', 'target', 'cluster', 'spark', 'asterisk', 'circle_half',
      'square', 'triangle', 'pentagon', 'octagon', 'circle', 'layers', 'zigzag', 'chevron', 'dots', 'cross', 'slash', 'arc',
      'hexagon', 'rectangle', 'rounded_square', 'parallel', 'angle', 'plus_square', 'minus', 'equals', 'percent', 'hash', 'infinity', 'cone',
      'ellipse', 'capsule', 'diamond_cross', 'nested_squares', 'three_bars', 'stairs', 't_shape', 'u_shape', 'star6', 'triangle_down', 'triangle_right', 'half_square',
      'sphere', 'brackets', 'arrow_up', 'arrow_right', 'arrow_diagonal', 'checker', 'smile', 'smile_heart', 'smile_wink', 'skull', 'robot', 'alien',
      'brain', 'thumbs_up', 'heart', 'heartbeat', 'user', 'users', 'sun', 'moon', 'star', 'cloud', 'cloud_lightning', 'umbrella',
      'lightning', 'flame', 'leaf', 'feather', 'tree', 'palm', 'burger', 'pizza', 'bowl', 'cookie', 'coffee', 'cup',
      'gift', 'soccer', 'basketball', 'dumbbell', 'runner', 'wand', 'joystick', 'dice', 'music', 'paint_roller', 'binoculars', 'gavel',
      'house', 'flag', 'globe', 'compass', 'mountain', 'castle', 'building', 'store', 'car', 'bike', 'plane', 'rocket',
      'hourglass', 'currency', 'crown', 'graduation', 'clock', 'bell', 'lightbulb', 'book', 'bookmark', 'tag', 'credit_card', 'mail',
      'inbox', 'box', 'pencil', 'briefcase', 'lock', 'shield', 'wrench', 'flask', 'dna', 'pill', 'first_aid', 'cart',
      'power', 'terminal', 'code', 'cpu', 'database', 'server', 'laptop', 'monitor', 'smartphone', 'watch', 'headphones', 'mic',
      'camera', 'wifi', 'bluetooth', 'router', 'plug', 'bug', 'android', 'apple', 'chrome', 'discord', 'figma', 'github',
      'gitlab', 'linear', 'notion', 'openai', 'claude', 'slack', 'chart_bar', 'chart_pie', 'gauge', 'chat', 'quote', 'checklist',
      'calendar', 'settings', 'link', 'refresh', 'map_pin', 'check_circle'
    )
  ),
  color TEXT CHECK (
    color IS NULL OR color IN (
      'teal', 'blue', 'violet', 'rose', 'coral', 'amber', 'green', 'neutral'
    )
  ),
  CONSTRAINT projects_name_shape CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 60),
  CONSTRAINT projects_personal_name CHECK (NOT personal OR name = 'diario')
);

INSERT INTO projects_new (id, user_id, name, personal, created_at, updated_at, description, glyph, color)
SELECT id, user_id, name, personal, created_at, updated_at, description, glyph, color
FROM projects;

DROP TABLE projects;
ALTER TABLE projects_new RENAME TO projects;

CREATE UNIQUE INDEX projects_user_name_unique ON projects (user_id, lower(name));
CREATE UNIQUE INDEX projects_user_personal_unique ON projects (user_id) WHERE personal;
