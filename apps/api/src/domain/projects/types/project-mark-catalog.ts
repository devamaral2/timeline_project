/** A grade quadrada em que os tracos dos glifos sao desenhados, e a espessura do traco nela. */
export const PROJECT_MARK_GRID = 16;
export const PROJECT_MARK_STROKE_WIDTH = 1.4;

/** O catalogo da marca do projeto (ADR 0034), cada lista na ordem em que se mostra na escolha. */
export interface ProjectMarkCatalog {
  categories: { id: string; label: string }[];
  glyphs: { id: string; label: string; category: string; paths: string[] }[];
  /** `hue` e o matiz OKLCH (0 a 359), ou `null` na cor neutra. */
  colors: { id: string; label: string; hue: number | null }[];
}
