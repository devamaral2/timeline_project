-- Glifo e cor opcionais escolhidos pela pessoa nos detalhes do projeto.
-- NULL mantem o comportamento automatico pelo nome (ou neutro em wave para o diario).
ALTER TABLE projects ADD COLUMN glyph TEXT CHECK (
  glyph IS NULL OR glyph IN (
    'knot', 'tile', 'diamond', 'benzene', 'grid', 'branch', 'power', 'hourglass',
    'house', 'wave', 'sun', 'currency', 'target', 'cluster', 'spark', 'flag'
  )
);

ALTER TABLE projects ADD COLUMN color TEXT CHECK (
  color IS NULL OR color IN (
    'teal', 'blue', 'violet', 'rose', 'coral', 'amber', 'green', 'neutral'
  )
);
