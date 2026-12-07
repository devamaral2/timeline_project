import type { ProjectMarkCatalogDto } from "@repo/contracts";

/**
 * Um catálogo da marca pequeno, com os glifos, categorias e cores que os testes usam. Os traços são inventados de
 * propósito: o que aparece desenhado só pode ter vindo daqui.
 */
export const MARK_CATALOG: ProjectMarkCatalogDto = {
  version: "catalogo-de-teste",
  grid: 16,
  strokeWidth: 1.4,
  categories: [
    { id: "shapes", label: "Formas" },
    { id: "nature", label: "Natureza e clima" },
    { id: "food", label: "Comida e bebida" },
    { id: "places", label: "Lugares e viagens" },
  ],
  glyphs: [
    { id: "knot", label: "Nó / entrelaçado", category: "shapes", paths: ["M1 1h1", "M1 2h1"] },
    { id: "wave", label: "Pulso / movimento", category: "shapes", paths: ["M2 1h1"] },
    { id: "triangle", label: "Triângulo", category: "shapes", paths: ["M3 1h1"] },
    { id: "hexagon", label: "Hexágono", category: "shapes", paths: ["M4 1h1"] },
    { id: "sun", label: "Dia / ciclo solar", category: "nature", paths: ["M5 1h1"] },
    { id: "coffee", label: "Café", category: "food", paths: ["M6 1h1"] },
    { id: "rocket", label: "Foguete / lançamento", category: "places", paths: ["M7 1h1"] },
  ],
  colors: [
    { id: "teal", label: "Verde-água", hue: 185 },
    { id: "blue", label: "Azul", hue: 245 },
    { id: "violet", label: "Violeta", hue: 288 },
    { id: "rose", label: "Rosa", hue: 345 },
    { id: "coral", label: "Coral", hue: 22 },
    { id: "amber", label: "Âmbar", hue: 77 },
    { id: "green", label: "Verde", hue: 140 },
    { id: "neutral", label: "Neutro", hue: null },
  ],
};
