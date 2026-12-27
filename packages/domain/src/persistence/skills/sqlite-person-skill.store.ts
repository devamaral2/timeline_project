import { c, rowDecoder, sql, type SqliteDatabase } from "@repo/sqlite";
import type { PersonSkill, PersonSkillStore, PersonSkillWithFiles, SkillFiles } from "../../skills/person-skill-store";

const columns = {
  id: c.text,
  name: c.text,
  description: c.text,
  source: c.text,
  path: c.text,
  commit: c.text,
  tree: c.text,
  onlyWhenAsked: c.boolean,
  needsComputer: c.boolean,
};
const row = rowDecoder(columns);
const rowWithFiles = rowDecoder({ ...columns, files: c.json<SkillFiles>() });

const byPerson = (userId: string) => sql`
  SELECT id, name, description, source, path, commit_sha AS "commit", tree_sha AS "tree", only_when_asked AS "onlyWhenAsked", needs_computer AS "needsComputer"
  FROM person_skills WHERE user_id = ${userId} ORDER BY name`;

export class SqlitePersonSkillStore implements PersonSkillStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  list(userId: string): Promise<PersonSkill[]> {
    return this.db.all(byPerson(userId), row);
  }

  async read(userId: string, ids: readonly string[]): Promise<PersonSkillWithFiles[]> {
    if (ids.length === 0) return [];
    return this.db.all(
      sql`
        SELECT id, name, description, source, path, commit_sha AS "commit", tree_sha AS "tree", only_when_asked AS "onlyWhenAsked", needs_computer AS "needsComputer", files
        FROM person_skills WHERE user_id = ${userId} AND id IN (SELECT value FROM json_each(${sql.json(ids)})) ORDER BY name`,
      rowWithFiles,
    );
  }

  save(userId: string, decide: (current: readonly PersonSkill[]) => PersonSkillWithFiles): Promise<PersonSkill> {
    return this.db.transaction(async (tx) => {
      const { files, ...skill } = decide(await tx.all(byPerson(userId), row));
      const now = this.clock();
      await tx.execute(sql`
        INSERT INTO person_skills (id, user_id, name, description, source, path, commit_sha, tree_sha, only_when_asked, needs_computer, files, created_at, updated_at)
        VALUES (${skill.id}, ${userId}, ${skill.name}, ${skill.description}, ${skill.source}, ${skill.path}, ${skill.commit}, ${skill.tree},
          ${skill.onlyWhenAsked ? 1 : 0}, ${skill.needsComputer ? 1 : 0}, ${sql.json(files)}, ${now}, ${now})
        ON CONFLICT (id) DO UPDATE SET
          name = excluded.name, description = excluded.description, source = excluded.source, commit_sha = excluded.commit_sha, tree_sha = excluded.tree_sha,
          only_when_asked = excluded.only_when_asked, needs_computer = excluded.needs_computer, files = excluded.files, updated_at = excluded.updated_at`);
      return skill;
    });
  }

  async remove(userId: string, id: string): Promise<boolean> {
    return (await this.db.execute(sql`DELETE FROM person_skills WHERE id = ${id} AND user_id = ${userId}`)).rowCount > 0;
  }
}
