import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NAMED_PROJECT_GLYPH_IDS,
  PROJECT_GLYPH_CATEGORIES,
  PROJECT_GLYPHS,
} from "../../packages/theme/src/project-mark";

export const generatedProjectGlyphsPath = resolve(
  fileURLToPath(
    new URL("../../apps/mobile/app/src/main/java/app/braid/mobile/core/designsystem/ProjectGlyphs.kt", import.meta.url),
  ),
);

const GENERATED_HEADER = "// GERADO por scripts/mobile/generate-project-glyphs.ts — não edite";
const MAX_CHUNK = 72;

function escapeKotlinString(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replaceAll("$", "\\$");
}

function formatStringLiteral(value: string, indent: string): string {
  const escaped = escapeKotlinString(value);
  if (escaped.length <= MAX_CHUNK) {
    return `"${escaped}"`;
  }
  const chunks: string[] = [];
  for (let offset = 0; offset < escaped.length; offset += MAX_CHUNK) {
    chunks.push(`"${escaped.slice(offset, offset + MAX_CHUNK)}"`);
  }
  return chunks.join(` +\n${indent}`);
}

export function renderProjectGlyphsKotlin(): string {
  const categories = PROJECT_GLYPH_CATEGORIES.map(
    (category) => `        ProjectGlyphCategory("${category.id}", "${escapeKotlinString(category.label)}"),`,
  ).join("\n");

  const options = PROJECT_GLYPHS.map(
    (glyph) =>
      `        ProjectGlyphOption("${glyph.id}", "${escapeKotlinString(glyph.label)}", "${glyph.category}"),`,
  ).join("\n");

  const namedIds = NAMED_PROJECT_GLYPH_IDS.map((id) => `        "${id}",`).join("\n");

  const entries = PROJECT_GLYPHS.map((glyph) => {
    const renderedPaths = glyph.paths
      .map((path) => {
        const literal = formatStringLiteral(path, "                    ");
        return `                ${literal},`;
      })
      .join("\n");
    return `        "${glyph.id}" to\n            listOf(\n${renderedPaths}\n            ),`;
  }).join("\n");

  return `${GENERATED_HEADER}
// A fonte da verdade está em packages/theme/src/project-mark.ts.

package app.braid.mobile.core.designsystem

data class ProjectGlyphCategory(
    val id: String,
    val label: String,
)

data class ProjectGlyphOption(
    val id: String,
    val label: String,
    val category: String,
)

val ProjectGlyphCategories =
    listOf(
${categories}
    )

val ProjectGlyphOptions =
    listOf(
${options}
    )

internal val NamedProjectGlyphIds =
    listOf(
${namedIds}
    )

private val GlyphPathsById: Map<String, List<String>> =
    mapOf(
${entries}
    )

/** Os traços de cada glifo de projeto na grade de 16×16, iguais aos de \`packages/theme/src/project-mark.ts\`. */
internal fun projectGlyphParts(glyphId: String): List<SvgPart> {
    val paths = GlyphPathsById[glyphId] ?: error("Glifo desconhecido: $glyphId")
    return paths.map { SvgPart(it) }
}
`;
}

export function generateProjectGlyphs(): void {
  const content = renderProjectGlyphsKotlin();
  mkdirSync(dirname(generatedProjectGlyphsPath), { recursive: true });
  writeFileSync(generatedProjectGlyphsPath, content, "utf8");
}

export function checkProjectGlyphs(): void {
  const expected = renderProjectGlyphsKotlin();
  const actual = readFileSync(generatedProjectGlyphsPath, "utf8");
  if (actual !== expected) {
    throw new Error("ProjectGlyphs.kt is stale; run pnpm --filter @repo/mobile run generate:glyphs");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  if (process.argv.includes("--check")) {
    checkProjectGlyphs();
    console.log(`Checked ${generatedProjectGlyphsPath}`);
  } else {
    generateProjectGlyphs();
    console.log(`Generated ${generatedProjectGlyphsPath}`);
  }
}
