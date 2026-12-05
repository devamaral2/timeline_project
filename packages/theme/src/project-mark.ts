import { hueForTag } from "./theme";

/**
 * Os 16 glifos da marca de projeto, desenhados na grade de 16×16 em traço
 * uniforme (`stroke-width: 1.4`). Os caminhos usam `d` puro de SVG para que web
 * e Android (`PathParser`) desenhem exatamente a mesma forma, sem caixa nem
 * borda — só a linha na cor do projeto.
 */
export const PROJECT_GLYPHS = [
  {
    id: "knot",
    label: "Nó / entrelaçado",
    paths: [
      "M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4",
      "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7 -1.7V5.8ZM10.2 5.8h1.7a1.6 1.6 0 1 0 -1.7 -1.7V5.8ZM5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7ZM10.2 10.2h1.7a1.6 1.6 0 1 1 -1.7 1.7v-1.7Z",
    ],
  },
  {
    id: "tile",
    label: "Janela dividida / tiling",
    paths: [
      "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
      "M7.2 2.5L7.2 13.5",
      "M7.2 8L13.5 8",
    ],
  },
  {
    id: "diamond",
    label: "Núcleo / cristal",
    paths: [
      "M8 2L14 8L8 14L2 8Z",
      "M8 5.6L10.4 8L8 10.4L5.6 8Z",
    ],
  },
  {
    id: "benzene",
    label: "Estrutura molecular",
    paths: [
      "M8 2L13 4.9L13 11.1L8 14L3 11.1L3 4.9Z",
      "M8 4.4L11 6.1",
      "M11 9.9L8 11.6",
      "M5 6.1L5 9.9",
    ],
  },
  {
    id: "grid",
    label: "Grade / blocos",
    paths: [
      "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
      "M8 2.5L8 13.5",
      "M2.5 8L13.5 8",
    ],
  },
  {
    id: "branch",
    label: "Bifurcação / rota",
    paths: [
      "M2.5 5h3.2l4.2 6h3.6",
      "M9.9 5h3.6",
    ],
  },
  {
    id: "power",
    label: "Energia / máquina",
    paths: [
      "M8 2.2L8 7.5",
      "M4.6 4.4a5.2 5.2 0 1 0 6.8 0",
    ],
  },
  {
    id: "hourglass",
    label: "Fluxo / tempo",
    paths: [
      "M4 2.5L12 2.5",
      "M4 13.5L12 13.5",
      "M4.8 2.5v2.2L8 8l3.2 -3.3V2.5M4.8 13.5v-2.2L8 8l3.2 3.3v2.2",
    ],
  },
  {
    id: "house",
    label: "Casa / abrigo",
    paths: [
      "M2.5 7.5L8 2.8l5.5 4.7",
      "M4.2 6.3v6.9h7.6V6.3",
      "M6.8 13.2V9.7h2.4v3.5",
    ],
  },
  {
    id: "wave",
    label: "Pulso / movimento",
    paths: [
      "M2 8.2c1.4 -3.4 3.2 -3.4 4.4 0s3 3.4 4.4 0 2.2 -2.2 3.2 -0.2",
    ],
  },
  {
    id: "sun",
    label: "Dia / ciclo solar",
    paths: [
      "M5.4 8a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z",
      "M8 2L8 3.4",
      "M8 12.6L8 14",
      "M2 8L3.4 8",
      "M12.6 8L14 8",
      "M3.8 3.8L4.8 4.8",
      "M11.2 11.2L12.2 12.2",
      "M12.2 3.8L11.2 4.8",
      "M4.8 11.2L3.8 12.2",
    ],
  },
  {
    id: "currency",
    label: "Moeda / recurso",
    paths: [
      "M4.9 8a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0Z",
      "M3.4 3.4L5.6 5.6",
      "M12.6 3.4L10.4 5.6",
      "M3.4 12.6L5.6 10.4",
      "M12.6 12.6L10.4 10.4",
    ],
  },
  {
    id: "target",
    label: "Alvo / foco",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z",
    ],
  },
  {
    id: "cluster",
    label: "Quatro pontos / coleção",
    paths: [
      "M8 2.2L9.6 3.8L8 5.4L6.4 3.8Z",
      "M8 10.6L9.6 12.2L8 13.8L6.4 12.2Z",
      "M3.8 6.4L5.4 8L3.8 9.6L2.2 8Z",
      "M12.2 6.4L13.8 8L12.2 9.6L10.6 8Z",
    ],
  },
  {
    id: "spark",
    label: "Faísca / estrela",
    paths: [
      "M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z",
    ],
  },
  {
    id: "flag",
    label: "Marco / destino",
    paths: [
      "M4 2.5L4 13.8",
      "M4 3h8.4l-2 3l2 3H4",
    ],
  },
] as const;

export type ProjectGlyphId = (typeof PROJECT_GLYPHS)[number]["id"];

export interface ProjectGlyph {
  readonly id: ProjectGlyphId;
  readonly label: string;
  readonly paths: readonly string[];
}

export const PROJECT_GLYPH_IDS = PROJECT_GLYPHS.map((glyph) => glyph.id) as readonly ProjectGlyphId[];

export const PERSONAL_PROJECT_GLYPH_ID: ProjectGlyphId = "wave";

export const NAMED_PROJECT_GLYPH_IDS = PROJECT_GLYPHS.map((glyph) => glyph.id).filter(
  (id): id is Exclude<ProjectGlyphId, "wave"> => id !== PERSONAL_PROJECT_GLYPH_ID,
);

const GLYPHS_BY_ID = new Map<ProjectGlyphId, ProjectGlyph>(
  PROJECT_GLYPHS.map((glyph) => [glyph.id, glyph]),
);

/** As 8 cores predefinidas de um projeto, alinhadas aos matizes da paleta Braid em OKLCH (ou neutro). */
export const PROJECT_COLORS = [
  { id: "teal", label: "Verde-água", hue: 185 },
  { id: "blue", label: "Azul", hue: 245 },
  { id: "violet", label: "Violeta", hue: 288 },
  { id: "rose", label: "Rosa", hue: 345 },
  { id: "coral", label: "Coral", hue: 22 },
  { id: "amber", label: "Âmbar", hue: 77 },
  { id: "green", label: "Verde", hue: 140 },
  { id: "neutral", label: "Neutro", hue: null },
] as const;

export type ProjectColorId = (typeof PROJECT_COLORS)[number]["id"];

export interface ProjectColor {
  readonly id: ProjectColorId;
  readonly label: string;
  readonly hue: number | null;
}

export const PROJECT_COLOR_IDS = PROJECT_COLORS.map((color) => color.id) as readonly ProjectColorId[];

const COLORS_BY_ID = new Map<ProjectColorId, ProjectColor>(
  PROJECT_COLORS.map((color) => [color.id, color]),
);

const GLYPH_HASH_SEED = 5381;
const GLYPH_HASH_MULTIPLIER = 33;

/**
 * Hash DJB2 sem sinal de 32 bits sobre as unidades UTF-16 do nome, separado do
 * multiplicador 31 de `hueForTag` para que cor e glifo não variem em lockstep.
 */
function glyphHash(name: string): number {
  let hash = GLYPH_HASH_SEED;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * GLYPH_HASH_MULTIPLIER + name.charCodeAt(index)) >>> 0;
  }
  return hash;
}

/** O identificador do glifo do projeto: usa o escolhido se válido; senão `wave` no padrão e hash nos demais. */
export function projectGlyphId(project: { name: string; personal: boolean; glyph?: ProjectGlyphId | null }): ProjectGlyphId {
  if (project.glyph && GLYPHS_BY_ID.has(project.glyph)) return project.glyph;
  if (project.personal) return PERSONAL_PROJECT_GLYPH_ID;
  const index = glyphHash(project.name) % NAMED_PROJECT_GLYPH_IDS.length;
  return NAMED_PROJECT_GLYPH_IDS[index] ?? NAMED_PROJECT_GLYPH_IDS[0];
}

/** O glifo completo para o identificador informado. */
export function projectGlyphById(id: ProjectGlyphId): ProjectGlyph {
  return GLYPHS_BY_ID.get(id) ?? PROJECT_GLYPHS[0];
}

/** O glifo da marca do projeto. */
export function projectGlyphOf(project: { name: string; personal: boolean; glyph?: ProjectGlyphId | null }): ProjectGlyph {
  return projectGlyphById(projectGlyphId(project));
}

/** A cor predefinida pelo identificador informado. */
export function projectColorById(id: ProjectColorId): ProjectColor | undefined {
  return COLORS_BY_ID.get(id);
}

/**
 * O matiz (0–359) da marca do projeto, ou `null` quando neutra (`--muted-foreground`): usa a cor escolhida quando
 * informada; senão neutro no `diario` (`personal`) e `hueForTag(name)` nos demais.
 */
export function projectHueOf(project: { name: string; personal: boolean; color?: ProjectColorId | null }): number | null {
  if (project.color && COLORS_BY_ID.has(project.color)) {
    return COLORS_BY_ID.get(project.color)?.hue ?? null;
  }
  if (project.personal) return null;
  return hueForTag(project.name);
}
