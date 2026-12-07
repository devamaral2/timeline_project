/**
 * `GET /api/projects/mark-catalog`: o catalogo da marca do projeto (ADR 0034), com os glifos, as categorias e as cores
 * que podem ser escolhidos. Cada lista vem na ordem em que se mostra na escolha. O mesmo para todos os usuarios.
 */
export interface ProjectMarkCatalogDto {
  /** Muda quando o conteudo muda. E tambem o `ETag` da rota: com ele em `If-None-Match`, a resposta e 304 sem corpo. */
  version: string;
  /** O lado da grade quadrada em que os tracos foram desenhados (o `viewBox`). */
  grid: number;
  /** A espessura do traco, em unidades da grade. As pontas e as juntas sao redondas. */
  strokeWidth: number;
  categories: { id: string; label: string }[];
  glyphs: {
    id: string;
    label: string;
    /** O `id` de uma categoria. */
    category: string;
    /** Os tracos, cada um um `d` de SVG, sem preenchimento. */
    paths: string[];
  }[];
  /** `hue` e o matiz OKLCH (0 a 359), ou `null` na cor neutra. O tom e do tema de cada app. */
  colors: { id: string; label: string; hue: number | null }[];
}
