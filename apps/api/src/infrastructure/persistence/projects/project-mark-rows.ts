import { automaticProjectMark, ProjectValidationError, type ProjectMark } from "../../../domain";
import { c, rowDecoder, sql } from "@repo/sqlite";
import type { Db, Tx } from "../shared/tx";

/** A marca de projeto na hora de gravar e de ler os detalhes: o que a regra automatica e a escolha tiram do catalogo. */

const poolRow = rowDecoder({ id: c.text });

/** Os glifos do sorteio automatico, na ordem em que o hash os escolhe. */
export async function automaticGlyphPool(db: Pick<Db, "all">): Promise<string[]> {
  const rows = await db.all(
    sql`SELECT id FROM project_glyphs WHERE auto_position IS NOT NULL ORDER BY auto_position`,
    poolRow,
  );
  return rows.map((row) => row.id);
}

export async function automaticMarkOf(db: Pick<Db, "all">, project: { name: string; personal: boolean }): Promise<ProjectMark> {
  return automaticProjectMark(project, await automaticGlyphPool(db));
}

/** `ProjectValidationError` quando o glifo nao esta no catalogo. */
export async function assertCatalogGlyph(tx: Tx, glyph: string): Promise<void> {
  const found = await tx.get(sql`SELECT id FROM project_glyphs WHERE id = ${glyph}`);
  if (!found) throw new ProjectValidationError("Invalid project glyph");
}

/** O matiz de uma cor do catalogo (`null` na neutra). `ProjectValidationError` quando ela nao esta nele. */
export async function catalogHueOf(tx: Tx, color: string): Promise<number | null> {
  const found = await tx.get<{ hue: number | null }>(sql`SELECT hue FROM project_colors WHERE id = ${color}`);
  if (!found) throw new ProjectValidationError("Invalid project color");
  return found.hue;
}
