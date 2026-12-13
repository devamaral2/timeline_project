import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/** A migration `0002_transcricao_do_youtube`: o documento de um pedido de transcrição deixa de ser nota. */
test("só o documento de um pedido de transcrição passa a ser youtube_transcript", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0002_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });

  db.exec(`
    INSERT INTO projects (id, user_id, name, personal) VALUES ('p1', 'user-1', 'diario', 1);
    INSERT INTO artifacts (id, user_id, type, name, data, updated_at) VALUES
      ('video', 'user-1', 'text', 'Entrevista', '{"body":"Fonte: [YouTube](https://www.youtube.com/watch?v=dQw4w9WgXcQ)"}', '2026-01-02T03:04:05.000Z'),
      ('page', 'user-1', 'text', 'Início do YouTube', '{"body":"Fonte: [YouTube](https://www.youtube.com/)"}', '2026-01-02T03:04:05.000Z'),
      ('other', 'user-2', 'text', 'De outra pessoa', '{"body":"nota"}', '2026-01-02T03:04:05.000Z');
    INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name, data) VALUES
      ('t1', 'user-1', 'p1', 'agent', 'save_content_with_transcription', 'completed', 'Transcrição', '{"artifactId":"video"}'),
      ('t2', 'user-1', 'p1', 'agent', 'save_content', 'completed', 'Página', '{"artifactId":"page"}'),
      ('t3', 'user-1', 'p1', 'agent', 'save_content_with_transcription', 'completed', 'Alheio', '{"artifactId":"other"}');`);

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  expect(db.prepare("SELECT id, type, updated_at FROM artifacts WHERE user_id IS NOT NULL ORDER BY id").all().map((row) => ({ ...row }))).toEqual([
    { id: "other", type: "text", updated_at: "2026-01-02T03:04:05.000Z" },
    { id: "page", type: "text", updated_at: "2026-01-02T03:04:05.000Z" },
    { id: "video", type: "youtube_transcript", updated_at: "2026-01-02T03:04:05.000Z" },
  ]);
});
