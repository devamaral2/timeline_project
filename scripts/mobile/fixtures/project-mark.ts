/**
 * Fixtures da marca do projeto: a resposta de `GET /api/projects/mark-catalog`, saída do caso de uso da API sobre um
 * banco recém-migrado (os glifos e as cores que o servidor tem), e a cor que cada tema dá a um matiz. O catálogo e a
 * marca de cada projeto são do servidor; só o tom é do tema.
 */
import { projectMarkCatalogSchema } from "../../../packages/contracts/src/schemas";
import { blackTheme, darkTheme, lightTheme, oklchToCss, type Theme } from "../../../packages/theme/src/index";
import { GetProjectMarkCatalogUseCase } from "../../../apps/api/src/features/get-project-mark-catalog/get-project-mark-catalog.usecase";
import { SqliteProjectMarkCatalogQuery, openAppDatabase } from "@repo/domain/persistence";
import { glyphFrame } from "../../../apps/web/src/lib/projects/glyph-frame";

/** Os matizes dos projetos e das cores dos fixtures; `null` é a marca neutra. */
const HUES = [null, 4, 22, 140, 185, 210, 227, 245, 338, 345];

/** Os tamanhos em que a marca é desenhada: a linha da tarefa e da agenda, o padrão e o título do projeto. */
const MARK_SIZES = [14, 16, 24];

/** A cor do traço em um tema: o matiz com a luminosidade e o croma das tags; sem matiz, o cinza do texto apagado. */
function tones(theme: Theme) {
  return HUES.map((hue) => ({
    hue,
    color: hue === null
      ? theme.colors.mutedForeground
      : oklchToCss({ lightness: theme.tag.lightness, chroma: theme.tag.chroma, hue, alpha: 1 }),
  }));
}

export async function projectMarkFixtures(): Promise<Record<string, unknown>> {
  const database = openAppDatabase(":memory:", { memory: true });
  try {
    const catalog = projectMarkCatalogSchema.parse(
      await new GetProjectMarkCatalogUseCase(new SqliteProjectMarkCatalogQuery(database)).execute(),
    );
    return {
      "project-mark-catalog": catalog,
      // O catálogo de antes de o glifo `sun` entrar: quem o guardou busca de novo quando um projeto cita `sun`.
      "project-mark-catalog-older": projectMarkCatalogSchema.parse({
        ...catalog,
        version: `${catalog.version}-anterior`,
        glyphs: catalog.glyphs.filter((glyph) => glyph.id !== "sun"),
      }),
      "project-mark-frames": catalog.glyphs.flatMap(({ id, paths }) =>
        MARK_SIZES.map((size) => ({ id, size, ...glyphFrame(paths, size, catalog.grid) })),
      ),
      "project-mark-tones": { light: tones(lightTheme), dark: tones(darkTheme), black: tones(blackTheme) },
    };
  } finally {
    database.close();
  }
}
