import type { ProjectMarkCatalog } from "../../../domain";
import type { ProjectMarkCatalogQuery } from "../../../domain/ports";
import { projectColors, projectGlyphCategories, projectGlyphs } from "../database/tables";
import { sql } from "@repo/sqlite";
import type { Db } from "../shared/tx";

export class SqliteProjectMarkCatalogQuery implements ProjectMarkCatalogQuery {
  constructor(private readonly db: Db) {}

  async read(): Promise<ProjectMarkCatalog> {
    const categories = await this.db.all(
      sql`SELECT ${projectGlyphCategories.select()} FROM project_glyph_categories ORDER BY position, id`,
      projectGlyphCategories,
    );
    const glyphs = await this.db.all(
      sql`SELECT ${projectGlyphs.select()} FROM project_glyphs ORDER BY position, id`,
      projectGlyphs,
    );
    const colors = await this.db.all(
      sql`SELECT ${projectColors.select()} FROM project_colors ORDER BY position, id`,
      projectColors,
    );
    return {
      categories: categories.map(({ id, label }) => ({ id, label })),
      glyphs: glyphs.map(({ id, label, categoryId, paths }) => ({ id, label, category: categoryId, paths })),
      colors: colors.map(({ id, label, hue }) => ({ id, label, hue })),
    };
  }
}
