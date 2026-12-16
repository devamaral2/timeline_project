-- Cache compartilhado dos guias iniciais de conexoes do Composio (por toolkit_slug).
-- Gerado na primeira visita por um job `toolkit-guide` do worker e servido em cache nas seguintes.
CREATE TABLE composio_toolkit_guides (
  toolkit_slug TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('generating', 'ready', 'failed')),
  guide_json TEXT CHECK (guide_json IS NULL OR (json_valid(guide_json) AND json_type(guide_json) = 'object')),
  tool_count INTEGER,
  run_id TEXT,
  error TEXT,
  generated_at TEXT,
  updated_at TEXT NOT NULL
);
