import { hueForTag } from "./theme";

export const PROJECT_GLYPH_CATEGORIES = [
  { id: "shapes", label: "Formas" },
  { id: "people", label: "Rostos e pessoas" },
  { id: "nature", label: "Natureza e clima" },
  { id: "food", label: "Comida e bebida" },
  { id: "activity", label: "Atividades" },
  { id: "places", label: "Lugares e viagens" },
  { id: "objects", label: "Objetos" },
  { id: "tech", label: "Tecnologia" },
  { id: "platforms", label: "Plataformas" },
  { id: "interface", label: "Interface" },
] as const;

export type ProjectGlyphCategoryId = (typeof PROJECT_GLYPH_CATEGORIES)[number]["id"];

export interface ProjectGlyphCategory {
  readonly id: ProjectGlyphCategoryId;
  readonly label: string;
}

/**
 * Os 174 glifos da marca de projeto em 10 categorias, desenhados na grade de 16×16 em traço
 * uniforme (`stroke-width: 1.4`). Os caminhos usam `d` puro de SVG para que web
 * e Android (`PathParser`) desenhem exatamente a mesma forma, sem caixa nem
 * borda — só a linha na cor do projeto.
 */
export const PROJECT_GLYPHS = [
  // Formas (54)
  {
    id: "knot",
    label: "Nó / entrelaçado",
    category: "shapes",
    paths: [
      "M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4",
      "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7 -1.7V5.8ZM10.2 5.8h1.7a1.6 1.6 0 1 0 -1.7 -1.7V5.8ZM5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7ZM10.2 10.2h1.7a1.6 1.6 0 1 1 -1.7 1.7v-1.7Z",
    ],
  },
  {
    id: "tile",
    label: "Janela dividida / tiling",
    category: "shapes",
    paths: [
      "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
      "M7.2 2.5L7.2 13.5",
      "M7.2 8L13.5 8",
    ],
  },
  {
    id: "diamond",
    label: "Núcleo / cristal",
    category: "shapes",
    paths: [
      "M8 2L14 8L8 14L2 8Z",
      "M8 5.6L10.4 8L8 10.4L5.6 8Z",
    ],
  },
  {
    id: "benzene",
    label: "Estrutura molecular",
    category: "shapes",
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
    category: "shapes",
    paths: [
      "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
      "M8 2.5L8 13.5",
      "M2.5 8L13.5 8",
    ],
  },
  {
    id: "branch",
    label: "Bifurcação / rota",
    category: "shapes",
    paths: [
      "M2.5 5h3.2l4.2 6h3.6",
      "M9.9 5h3.6",
    ],
  },
  {
    id: "wave",
    label: "Pulso / movimento",
    category: "shapes",
    paths: [
      "M2 8.2c1.4 -3.4 3.2 -3.4 4.4 0s3 3.4 4.4 0 2.2 -2.2 3.2 -0.2",
    ],
  },
  {
    id: "target",
    label: "Alvo / foco",
    category: "shapes",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z",
    ],
  },
  {
    id: "cluster",
    label: "Quatro pontos / coleção",
    category: "shapes",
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
    category: "shapes",
    paths: [
      "M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z",
    ],
  },
  {
    id: "asterisk",
    label: "Asterisco",
    category: "shapes",
    paths: [
      "M8 2.2V13.8",
      "M2.9 5.1L13.1 10.9",
      "M13.1 5.1L2.9 10.9",
    ],
  },
  {
    id: "circle_half",
    label: "Contraste / ciclo",
    category: "shapes",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M8 2.5V13.5",
      "M8 5.2L11.2 5.2",
      "M8 8L13.5 8",
      "M8 10.8L11.2 10.8",
    ],
  },
  {
    id: "square",
    label: "Quadrado / caixa",
    category: "shapes",
    paths: [
      "M3 3H13V13H3Z",
    ],
  },
  {
    id: "triangle",
    label: "Triângulo",
    category: "shapes",
    paths: [
      "M8 2.5L13.8 13H2.2Z",
    ],
  },
  {
    id: "pentagon",
    label: "Pentágono",
    category: "shapes",
    paths: [
      "M8 2.2L13.5 6.2L11.4 12.7H4.6L2.5 6.2Z",
    ],
  },
  {
    id: "octagon",
    label: "Octógono",
    category: "shapes",
    paths: [
      "M5.4 2.5H10.6L13.5 5.4V10.6L10.6 13.5H5.4L2.5 10.6V5.4Z",
    ],
  },
  {
    id: "circle",
    label: "Círculo",
    category: "shapes",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
    ],
  },
  {
    id: "layers",
    label: "Camadas / pilha",
    category: "shapes",
    paths: [
      "M8 2.2L14 6L8 9.8L2 6Z",
      "M2 9L8 12.8L14 9",
    ],
  },
  {
    id: "zigzag",
    label: "Zigue-zague / onda",
    category: "shapes",
    paths: [
      "M2.5 5L6 11L9.5 5L13.5 11",
    ],
  },
  {
    id: "chevron",
    label: "Chevron / direção",
    category: "shapes",
    paths: [
      "M3.5 10.5L8 6L12.5 10.5",
    ],
  },
  {
    id: "dots",
    label: "Pontos / matriz",
    category: "shapes",
    paths: [
      "M4 4h0.01M8 4h0.01M12 4h0.01M4 8h0.01M8 8h0.01M12 8h0.01M4 12h0.01M8 12h0.01M12 12h0.01",
    ],
  },
  {
    id: "cross",
    label: "Cruz / soma",
    category: "shapes",
    paths: [
      "M8 2.5V13.5M2.5 8H13.5",
    ],
  },
  {
    id: "slash",
    label: "Diagonal / corte",
    category: "shapes",
    paths: [
      "M3 13L13 3",
    ],
  },
  {
    id: "arc",
    label: "Arco / ponte",
    category: "shapes",
    paths: [
      "M2.5 12.5a5.5 5.5 0 0 1 11 0",
    ],
  },
  {
    id: "hexagon",
    label: "Hexágono",
    category: "shapes",
    paths: [
      "M8 2.2L13.5 5.1V10.9L8 13.8L2.5 10.9V5.1Z",
    ],
  },
  {
    id: "rectangle",
    label: "Retângulo / barra",
    category: "shapes",
    paths: [
      "M2.5 5H13.5V11H2.5Z",
    ],
  },
  {
    id: "rounded_square",
    label: "Quadrado arredondado",
    category: "shapes",
    paths: [
      "M5.2 2.5H10.8A2.7 2.7 0 0 1 13.5 5.2V10.8A2.7 2.7 0 0 1 10.8 13.5H5.2A2.7 2.7 0 0 1 2.5 10.8V5.2A2.7 2.7 0 0 1 5.2 2.5Z",
    ],
  },
  {
    id: "parallel",
    label: "Paralelas / trilhos",
    category: "shapes",
    paths: [
      "M3 13L9 3",
      "M7 13L13 3",
    ],
  },
  {
    id: "angle",
    label: "Ângulo reto",
    category: "shapes",
    paths: [
      "M3 3V13H13",
    ],
  },
  {
    id: "plus_square",
    label: "Soma em caixa",
    category: "shapes",
    paths: [
      "M3 3H13V13H3Z",
      "M8 5.5V10.5M5.5 8H10.5",
    ],
  },
  {
    id: "minus",
    label: "Menos / traço",
    category: "shapes",
    paths: [
      "M3.5 8H12.5",
    ],
  },
  {
    id: "equals",
    label: "Igual",
    category: "shapes",
    paths: [
      "M3.5 6H12.5",
      "M3.5 10H12.5",
    ],
  },
  {
    id: "percent",
    label: "Porcentagem",
    category: "shapes",
    paths: [
      "M4 12L12 4",
      "M4.6 4.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z",
      "M9.2 11.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z",
    ],
  },
  {
    id: "hash",
    label: "Cerquilha",
    category: "shapes",
    paths: [
      "M6 3L5 13",
      "M11 3L10 13",
      "M3 6H12.5",
      "M3.5 10H13",
    ],
  },
  {
    id: "infinity",
    label: "Infinito",
    category: "shapes",
    paths: [
      "M8 8c-1.6 -2.2 -4.8 -2.2 -4.8 0s3.2 2.2 4.8 0s4.8 -2.2 4.8 0s-3.2 2.2 -4.8 0Z",
    ],
  },
  {
    id: "cone",
    label: "Cone",
    category: "shapes",
    paths: [
      "M8 2.5L13 12.5H3Z",
      "M3 12.5a5 1.6 0 0 0 10 0",
    ],
  },
  {
    id: "ellipse",
    label: "Elipse",
    category: "shapes",
    paths: [
      "M8 2.5a3.6 5.5 0 1 0 0 11a3.6 5.5 0 1 0 0 -11Z",
    ],
  },
  {
    id: "capsule",
    label: "Cápsula",
    category: "shapes",
    paths: [
      "M5 5H11A3 3 0 0 1 11 11H5A3 3 0 0 1 5 5Z",
    ],
  },
  {
    id: "diamond_cross",
    label: "Losango / eixos",
    category: "shapes",
    paths: [
      "M8 2L14 8L8 14L2 8Z",
      "M8 2V14",
      "M2 8H14",
    ],
  },
  {
    id: "nested_squares",
    label: "Quadrados concêntricos",
    category: "shapes",
    paths: [
      "M3 3H13V13H3Z",
      "M5.5 5.5H10.5V10.5H5.5Z",
    ],
  },
  {
    id: "three_bars",
    label: "Três colunas",
    category: "shapes",
    paths: [
      "M4 4V12",
      "M8 4V12",
      "M12 4V12",
    ],
  },
  {
    id: "stairs",
    label: "Escada",
    category: "shapes",
    paths: [
      "M3 12H6V9H9V6H12V3",
    ],
  },
  {
    id: "t_shape",
    label: "Forma T",
    category: "shapes",
    paths: [
      "M3 4H13",
      "M8 4V13",
    ],
  },
  {
    id: "u_shape",
    label: "Forma U",
    category: "shapes",
    paths: [
      "M4 3V9.5a4 4 0 0 0 8 0V3",
    ],
  },
  {
    id: "star6",
    label: "Estrela de seis pontas",
    category: "shapes",
    paths: [
      "M8 2.5L13 11.5H3Z",
      "M8 13.5L13 4.5H3Z",
    ],
  },
  {
    id: "triangle_down",
    label: "Triângulo invertido",
    category: "shapes",
    paths: [
      "M2.2 3H13.8L8 13.5Z",
    ],
  },
  {
    id: "triangle_right",
    label: "Triângulo lateral",
    category: "shapes",
    paths: [
      "M3 3V13L13 8Z",
    ],
  },
  {
    id: "half_square",
    label: "Meio quadrado",
    category: "shapes",
    paths: [
      "M3 3H8V13H3Z",
    ],
  },
  {
    id: "sphere",
    label: "Esfera",
    category: "shapes",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M2.8 6.5c1.2 1 3.2 1.6 5.2 1.6s4 -0.6 5.2 -1.6",
      "M2.8 9.5c1.2 -1 3.2 -1.6 5.2 -1.6s4 0.6 5.2 1.6",
    ],
  },
  {
    id: "brackets",
    label: "Colchetes",
    category: "shapes",
    paths: [
      "M6 3H4V13H6",
      "M10 3H12V13H10",
    ],
  },
  {
    id: "arrow_up",
    label: "Seta para cima",
    category: "shapes",
    paths: [
      "M8 13V3",
      "M4 7L8 3L12 7",
    ],
  },
  {
    id: "arrow_right",
    label: "Seta para a direita",
    category: "shapes",
    paths: [
      "M3 8H13",
      "M9 4L13 8L9 12",
    ],
  },
  {
    id: "arrow_diagonal",
    label: "Seta diagonal",
    category: "shapes",
    paths: [
      "M3 13L13 3",
      "M7 3H13V9",
    ],
  },
  {
    id: "checker",
    label: "Xadrez",
    category: "shapes",
    paths: [
      "M3 3H8V8H3Z",
      "M8 8H13V13H8Z",
    ],
  },

  // Rostos e pessoas (12)
  {
    id: "smile",
    label: "Sorriso",
    category: "people",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M5.9 6.3V6.6",
      "M10.1 6.3V6.6",
      "M5.4 9.5a3 3 0 0 0 5.2 0",
    ],
  },
  {
    id: "smile_heart",
    label: "Apaixonado",
    category: "people",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M5.9 7.2L4.9 6.2a0.6 0.6 0 0 1 1 -0.4a0.6 0.6 0 0 1 1 0.4Z",
      "M10.1 7.2L9.1 6.2a0.6 0.6 0 0 1 1 -0.4a0.6 0.6 0 0 1 1 0.4Z",
      "M5.6 9.8a2.8 2.8 0 0 0 4.8 0",
    ],
  },
  {
    id: "smile_wink",
    label: "Piscadela",
    category: "people",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M5.8 6.3V6.6",
      "M9.2 6.5H11",
      "M5.4 9.4a3 3 0 0 0 5.2 0",
      "M7.2 10.7v1.1a0.8 0.8 0 0 0 1.6 0v-1.1",
    ],
  },
  {
    id: "skull",
    label: "Caveira",
    category: "people",
    paths: [
      "M4 10.2V7.2a4 4 0 1 1 8 0v3h-1.6v2.3H5.6V10.2Z",
      "M5.5 7.4a0.7 0.7 0 1 0 1.4 0a0.7 0.7 0 1 0 -1.4 0Z",
      "M9.1 7.4a0.7 0.7 0 1 0 1.4 0a0.7 0.7 0 1 0 -1.4 0Z",
      "M7.2 10.7v1.8",
      "M8.8 10.7v1.8",
    ],
  },
  {
    id: "robot",
    label: "Robô",
    category: "people",
    paths: [
      "M8 2.2V4.2",
      "M4.2 4.2H11.8a1.2 1.2 0 0 1 1.2 1.2V11.2a1.2 1.2 0 0 1 -1.2 1.2H4.2a1.2 1.2 0 0 1 -1.2 -1.2V5.4a1.2 1.2 0 0 1 1.2 -1.2Z",
      "M2 7.2V9.4",
      "M14 7.2V9.4",
      "M6 7.3V7.6",
      "M10 7.3V7.6",
      "M6.2 10.1H9.8",
    ],
  },
  {
    id: "alien",
    label: "Alienígena",
    category: "people",
    paths: [
      "M5.2 2.8L6.2 4.5",
      "M10.8 2.8L9.8 4.5",
      "M3.5 6.5V5.2H5.2V4.5H10.8V5.2H12.5V6.5H13.8V10.5H12.2V8.8H10.5V11H5.5V8.8H3.8V10.5H2.2V6.5Z",
      "M6 6.8V7.6",
      "M10 6.8V7.6",
      "M5.5 12.8H7",
      "M9 12.8H10.5",
    ],
  },
  {
    id: "brain",
    label: "Cérebro / mente",
    category: "people",
    paths: [
      "M8 3.2C5.2 2.8 3 4.6 3.4 7C2.5 8.2 3 10.4 4.5 11.2C5 12.8 7 13.2 8 12V3.2Z",
      "M8 3.2C10.8 2.8 13 4.6 12.6 7C13.5 8.2 13 10.4 11.5 11.2C11 12.8 9 13.2 8 12",
      "M5.4 6.2c0.8 0 1.2 0.6 1.2 1.2",
      "M10.6 6.2c-0.8 0 -1.2 0.6 -1.2 1.2",
    ],
  },
  {
    id: "thumbs_up",
    label: "Positivo / aprovação",
    category: "people",
    paths: [
      "M2.5 7.2H5.2V13.2H2.5Z",
      "M5.2 7.2L7.5 2.8a1.2 1.2 0 0 1 2.2 0.7V6.2h2.8a1.2 1.2 0 0 1 1.2 1.4l-0.8 4.5a1.3 1.3 0 0 1 -1.3 1.1H5.2",
    ],
  },
  {
    id: "heart",
    label: "Coração",
    category: "people",
    paths: [
      "M8 13.2L3.2 8.4a3 3 0 0 1 4.8 -3.6a3 3 0 0 1 4.8 3.6Z",
    ],
  },
  {
    id: "heartbeat",
    label: "Batimento / saúde",
    category: "people",
    paths: [
      "M8 13.2L3.2 8.4a3 3 0 0 1 4.8 -3.6a3 3 0 0 1 4.8 3.6Z",
      "M3.8 8H6.1L7.2 6.2L8.7 9.8L9.8 8H12.2",
    ],
  },
  {
    id: "user",
    label: "Pessoa",
    category: "people",
    paths: [
      "M5.6 5.2a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0Z",
      "M3.2 13.5a4.8 4 0 0 1 9.6 0",
    ],
  },
  {
    id: "users",
    label: "Equipe / pessoas",
    category: "people",
    paths: [
      "M4.2 5.4a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z",
      "M2.2 13.2a4 3.4 0 0 1 8 0",
      "M10.2 4.6a1.8 1.8 0 0 1 0 3.6",
      "M11.4 9.8a3.2 3 0 0 1 2.4 3.4",
    ],
  },

  // Natureza e clima (12)
  {
    id: "sun",
    label: "Dia / ciclo solar",
    category: "nature",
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
    id: "moon",
    label: "Lua / noite",
    category: "nature",
    paths: [
      "M11.6 10.6a4.8 4.8 0 0 1 -6.2 -6.2a5.2 5.2 0 1 0 6.2 6.2Z",
      "M11.8 3.2V5.4",
      "M10.7 4.3H12.9",
    ],
  },
  {
    id: "star",
    label: "Estrela",
    category: "nature",
    paths: [
      "M8 2.2L9.8 5.9L13.8 6.5L10.9 9.3L11.6 13.3L8 11.4L4.4 13.3L5.1 9.3L2.2 6.5L6.2 5.9Z",
    ],
  },
  {
    id: "cloud",
    label: "Nuvem",
    category: "nature",
    paths: [
      "M4.8 12.2h6.8a2.5 2.5 0 0 0 0.4 -5a3.5 3.5 0 0 0 -6.7 -0.8a2.7 2.7 0 0 0 -0.5 5.8Z",
    ],
  },
  {
    id: "cloud_lightning",
    label: "Tempestade",
    category: "nature",
    paths: [
      "M4.5 10.4a2.4 2.4 0 0 1 0.3 -4.8a3.4 3.4 0 0 1 6.5 -0.7a2.3 2.3 0 0 1 0.4 4.5",
      "M8.6 8.2L6.6 11H8.8L7.4 13.8",
    ],
  },
  {
    id: "umbrella",
    label: "Guarda-chuva / chuva",
    category: "nature",
    paths: [
      "M2.5 8.5a5.5 5.5 0 0 1 11 0Z",
      "M8 8.5v3.8a1.4 1.4 0 0 1 -2.8 0",
      "M8 2.2V3",
    ],
  },
  {
    id: "lightning",
    label: "Raio",
    category: "nature",
    paths: [
      "M9 2L4 9h4l-1 5l5 -7H8Z",
    ],
  },
  {
    id: "flame",
    label: "Fogo / chama",
    category: "nature",
    paths: [
      "M8.3 2.2c1.8 2 3.8 4.1 3.8 6.7a4.1 4.1 0 0 1 -8.2 0c0 -1.6 0.8 -3 1.7 -4c0 1.2 0.7 1.9 1.5 1.9c-0.3 -1.6 0.2 -3.3 1.2 -4.6Z",
    ],
  },
  {
    id: "leaf",
    label: "Folha",
    category: "nature",
    paths: [
      "M13 3c-5.5 0 -9.5 3 -9.5 8c0 0.7 0.1 1.4 0.4 2c5 0 9.1 -4 9.1 -10Z",
      "M3 13l5.5 -5.5",
    ],
  },
  {
    id: "feather",
    label: "Pena",
    category: "nature",
    paths: [
      "M13.2 2.8c-2.8 0 -6.5 1.8 -8.2 5.4l-1.5 3.6l3.6 -1.5c3.6 -1.7 5.4 -5.4 6.1 -7.5Z",
      "M2.5 13.5L10.5 5.5",
    ],
  },
  {
    id: "tree",
    label: "Árvore",
    category: "nature",
    paths: [
      "M5.5 9.8a2.5 2.5 0 0 1 -0.6 -4.8a3.2 3.2 0 0 1 6.2 0a2.5 2.5 0 0 1 -0.6 4.8Z",
      "M8 9.8V13.8",
      "M6.2 13.8H9.8",
    ],
  },
  {
    id: "palm",
    label: "Palmeira",
    category: "nature",
    paths: [
      "M8.2 13.8c0 -2.8 0.4 -5.2 1 -7.5",
      "M9.2 6.3c-1.8 -1.6 -4.2 -1.6 -5.8 -0.2",
      "M9.2 6.3c-1.5 -2.2 -3.4 -3.2 -5.2 -2.8",
      "M9.2 6.3c1.6 -1.8 3.6 -1.8 4.8 -0.4",
      "M9.2 6.3c1.8 -0.5 3.2 0.6 3.6 2.2",
    ],
  },

  // Comida e bebida (6)
  {
    id: "burger",
    label: "Hambúrguer",
    category: "food",
    paths: [
      "M3 7a5 4 0 0 1 10 0Z",
      "M2.5 9.2H13.5",
      "M3.4 11.4H12.6a1.4 1.4 0 0 1 -1.4 1.4H4.8a1.4 1.4 0 0 1 -1.4 -1.4Z",
    ],
  },
  {
    id: "pizza",
    label: "Pizza",
    category: "food",
    paths: [
      "M8 2.5L13.2 12.8a9 9 0 0 1 -10.4 0Z",
      "M4.2 10.4a8 8 0 0 0 7.6 0",
      "M7.2 7.2a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z",
      "M8.6 9.5a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z",
    ],
  },
  {
    id: "bowl",
    label: "Tigela / refeição",
    category: "food",
    paths: [
      "M2.6 8.2H13.4a5.4 5.2 0 0 1 -10.8 0Z",
      "M9.2 3L7.2 8.2",
      "M11.6 3.5L8.6 8.2",
    ],
  },
  {
    id: "cookie",
    label: "Biscoito",
    category: "food",
    paths: [
      "M13.3 8.6a5.4 5.4 0 1 1 -4.7 -6a2 2 0 0 0 2.3 2.5a2 2 0 0 0 2.4 3.5Z",
      "M6.2 6.5V6.7",
      "M5.8 10V10.2",
      "M9.4 9.5V9.7",
    ],
  },
  {
    id: "coffee",
    label: "Café",
    category: "food",
    paths: [
      "M3.2 6.5H10.8V10.4a3.4 3.4 0 0 1 -3.4 3.4H6.6a3.4 3.4 0 0 1 -3.4 -3.4Z",
      "M10.8 7.4h1.3a1.4 1.4 0 0 1 0 2.8h-1.3",
      "M5.6 2.6v1.8",
      "M8.4 2.6v1.8",
    ],
  },
  {
    id: "cup",
    label: "Copo / bebida",
    category: "food",
    paths: [
      "M4 4.8H12",
      "M5.2 4.8L5.7 3H10.3L10.8 4.8",
      "M4.7 4.8L5.6 13.2H10.4L11.3 4.8",
      "M5 7.8H11",
    ],
  },

  // Atividades (12)
  {
    id: "gift",
    label: "Presente",
    category: "activity",
    paths: [
      "M2.5 5.4H13.5V7.6H2.5Z",
      "M3.5 7.6H12.5V13.4H3.5Z",
      "M8 5.4V13.4",
      "M8 5.4C6.5 5.4 5.2 4.5 5.2 3.6a1.3 1.3 0 0 1 2.4 -0.4L8 5.4L8.4 3.2a1.3 1.3 0 0 1 2.4 0.4C10.8 4.5 9.5 5.4 8 5.4Z",
    ],
  },
  {
    id: "soccer",
    label: "Futebol",
    category: "activity",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M8 5.8L10.1 7.3L9.3 9.7H6.7L5.9 7.3Z",
      "M8 2.5V5.8",
      "M10.1 7.3L13.1 6.3",
      "M5.9 7.3L2.9 6.3",
      "M9.3 9.7L11.2 12.4",
      "M6.7 9.7L4.8 12.4",
    ],
  },
  {
    id: "basketball",
    label: "Basquete",
    category: "activity",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M8 2.5V13.5",
      "M2.5 8H13.5",
      "M4.4 3.9a5.2 5.2 0 0 1 0 8.2",
      "M11.6 3.9a5.2 5.2 0 0 0 0 8.2",
    ],
  },
  {
    id: "dumbbell",
    label: "Treino / haltere",
    category: "activity",
    paths: [
      "M5.2 8H10.8",
      "M4 4.8V11.2",
      "M12 4.8V11.2",
      "M2.4 5.8V10.2",
      "M13.6 5.8V10.2",
    ],
  },
  {
    id: "runner",
    label: "Corrida",
    category: "activity",
    paths: [
      "M9.2 3.2a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z",
      "M4.5 7.2L7 5.8L9.6 6.6L11.8 5.6",
      "M8.8 6.4L7.4 9.5L4.4 11.4",
      "M7.4 9.5L10.4 10.6L11.2 13.5",
    ],
  },
  {
    id: "wand",
    label: "Varinha mágica",
    category: "activity",
    paths: [
      "M3 13L12 4",
      "M5 3.5V5.5",
      "M4 4.5H6",
      "M12 10.5V12.5",
      "M11 11.5H13",
    ],
  },
  {
    id: "joystick",
    label: "Jogo / controle",
    category: "activity",
    paths: [
      "M3 10.5H13V13.2H3Z",
      "M8 5.5V10.5",
      "M6.3 3.8a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0Z",
      "M10.8 9.2H12.2",
    ],
  },
  {
    id: "dice",
    label: "Dado",
    category: "activity",
    paths: [
      "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
      "M5.6 5.6V5.8",
      "M10.4 5.6V5.8",
      "M8 7.9V8.1",
      "M5.6 10.2V10.4",
      "M10.4 10.2V10.4",
    ],
  },
  {
    id: "music",
    label: "Música",
    category: "activity",
    paths: [
      "M6.2 11.5V4.2L12.6 3V10.2",
      "M3.8 11.5a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z",
      "M10.2 10.2a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z",
    ],
  },
  {
    id: "paint_roller",
    label: "Pintura / reforma",
    category: "activity",
    paths: [
      "M3.5 3H11.5V6.2H3.5Z",
      "M11.5 4.6H13V8.2L8 9.2V10.6",
      "M7.2 10.6H8.8V13.6H7.2Z",
    ],
  },
  {
    id: "binoculars",
    label: "Binóculos / exploração",
    category: "activity",
    paths: [
      "M3 10.2a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0 -4.2 0Z",
      "M8.8 10.2a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0 -4.2 0Z",
      "M3.3 9.2L4.6 4H6.8V8.2",
      "M12.7 9.2L11.4 4H9.2V8.2",
      "M6.8 6.2H9.2",
    ],
  },
  {
    id: "gavel",
    label: "Martelo / jurídico",
    category: "activity",
    paths: [
      "M7.5 3L11.2 6.7L9.3 8.6L5.6 4.9Z",
      "M7.4 6.8L3.2 11",
      "M9 13H13.5",
    ],
  },

  // Lugares e viagens (12)
  {
    id: "house",
    label: "Casa / abrigo",
    category: "places",
    paths: [
      "M2.5 7.5L8 2.8l5.5 4.7",
      "M4.2 6.3v6.9h7.6V6.3",
      "M6.8 13.2V9.7h2.4v3.5",
    ],
  },
  {
    id: "flag",
    label: "Marco / destino",
    category: "places",
    paths: [
      "M4 2.5L4 13.8",
      "M4 3h8.4l-2 3l2 3H4",
    ],
  },
  {
    id: "globe",
    label: "Globo / mundo",
    category: "places",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M2.5 8H13.5",
      "M8 2.5a2.8 5.5 0 0 0 0 11a2.8 5.5 0 0 0 0 -11Z",
    ],
  },
  {
    id: "compass",
    label: "Bússola",
    category: "places",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M10.4 5.6L8.8 8.8L5.6 10.4L7.2 7.2Z",
    ],
  },
  {
    id: "mountain",
    label: "Montanha",
    category: "places",
    paths: [
      "M2.2 13L7 4.2L10.4 10.6L11.8 8.2L13.8 13Z",
      "M5.4 7.2L7 8.4L8.6 7.2",
    ],
  },
  {
    id: "castle",
    label: "Castelo",
    category: "places",
    paths: [
      "M3 13.2V4.5H5V6.2H7V4.5H9V6.2H11V4.5H13V13.2Z",
      "M6.8 13.2V10.4a1.2 1.2 0 0 1 2.4 0v2.8",
    ],
  },
  {
    id: "building",
    label: "Prédio / instituição",
    category: "places",
    paths: [
      "M2.5 6.2L8 2.8L13.5 6.2Z",
      "M2.8 13.2H13.2",
      "M4.5 6.2V13.2",
      "M8 6.2V13.2",
      "M11.5 6.2V13.2",
    ],
  },
  {
    id: "store",
    label: "Loja / comércio",
    category: "places",
    paths: [
      "M2.5 6.5L3.6 3.2H12.4L13.5 6.5",
      "M2.5 6.5a1.8 1.8 0 0 0 3.6 0a1.8 1.8 0 0 0 3.8 0a1.8 1.8 0 0 0 3.6 0",
      "M3.8 8.2V13.2H12.2V8.2",
    ],
  },
  {
    id: "car",
    label: "Carro",
    category: "places",
    paths: [
      "M2.6 10.8V8.2L4.2 5H11.8L13.4 8.2V10.8H2.6Z",
      "M4 10.8V12.6",
      "M12 10.8V12.6",
      "M4.6 8.2H5.8",
      "M10.2 8.2H11.4",
    ],
  },
  {
    id: "bike",
    label: "Bicicleta",
    category: "places",
    paths: [
      "M2.2 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z",
      "M9.4 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z",
      "M4.4 11L7.4 6.5H10.5L11.6 11",
      "M7.4 6.5L8 11H4.4",
      "M6 5.2H7.6",
      "M9.8 5.2H11.4",
    ],
  },
  {
    id: "plane",
    label: "Avião / viagem",
    category: "places",
    paths: [
      "M13.2 2.8L9.5 6.5L11.6 12.2L10.2 13.4L7.4 8.6L5 11L5.4 12.8L4.2 13.6L3.4 11.6L1.8 10.8L2.6 9.6L4.4 10L6.8 7.6L2.4 4.8L3.6 3.4L9.2 5.5Z",
    ],
  },
  {
    id: "rocket",
    label: "Foguete / lançamento",
    category: "places",
    paths: [
      "M8 2.2c2.2 1.8 3 4.6 2.6 7.8H5.4c-0.4 -3.2 0.4 -6 2.6 -7.8Z",
      "M5.4 8.2L3.2 10.4V11.8L5.6 10.6",
      "M10.6 8.2L12.8 10.4V11.8L10.4 10.6",
      "M7 6.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
      "M6.6 12.2L8 13.8L9.4 12.2",
    ],
  },

  // Objetos (24)
  {
    id: "hourglass",
    label: "Fluxo / tempo",
    category: "objects",
    paths: [
      "M4 2.5L12 2.5",
      "M4 13.5L12 13.5",
      "M4.8 2.5v2.2L8 8l3.2 -3.3V2.5M4.8 13.5v-2.2L8 8l3.2 3.3v2.2",
    ],
  },
  {
    id: "currency",
    label: "Moeda / recurso",
    category: "objects",
    paths: [
      "M4.9 8a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0Z",
      "M3.4 3.4L5.6 5.6",
      "M12.6 3.4L10.4 5.6",
      "M3.4 12.6L5.6 10.4",
      "M12.6 12.6L10.4 10.4",
    ],
  },
  {
    id: "crown",
    label: "Coroa",
    category: "objects",
    paths: [
      "M2.5 12L3.5 5.2L6.2 8L8 4.2L9.8 8L12.5 5.2L13.5 12Z",
    ],
  },
  {
    id: "graduation",
    label: "Formatura / estudo",
    category: "objects",
    paths: [
      "M2 6.8L8 4L14 6.8L8 9.6Z",
      "M4.8 8.2V11.4c0 0.9 1.4 1.6 3.2 1.6s3.2 -0.7 3.2 -1.6V8.2",
      "M13 7.3V11",
    ],
  },
  {
    id: "clock",
    label: "Relógio",
    category: "objects",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M8 4.8V8L10.4 9.4",
    ],
  },
  {
    id: "bell",
    label: "Sino / alerta",
    category: "objects",
    paths: [
      "M4.2 10.6V7.2a3.8 3.8 0 0 1 7.6 0v3.4l1.2 1.4H3Z",
      "M6.8 12a1.2 1.2 0 0 0 2.4 0",
    ],
  },
  {
    id: "lightbulb",
    label: "Lâmpada / ideia",
    category: "objects",
    paths: [
      "M6 10.4V9.4c-1.1 -0.8 -1.8 -2 -1.8 -3.4a3.8 3.8 0 1 1 7.6 0c0 1.4 -0.7 2.6 -1.8 3.4v1Z",
      "M6.3 12.1H9.7",
      "M6.8 13.6H9.2",
    ],
  },
  {
    id: "book",
    label: "Livro",
    category: "objects",
    paths: [
      "M8 4.4c-1.4 -0.9 -3.4 -1 -5 -0.6v8.4c1.6 -0.4 3.6 -0.3 5 0.6c1.4 -0.9 3.4 -1 5 -0.6V3.8c-1.6 -0.4 -3.6 -0.3 -5 0.6Z",
      "M8 4.4V12.8",
    ],
  },
  {
    id: "bookmark",
    label: "Marcador",
    category: "objects",
    paths: [
      "M4.5 2.5H11.5V13.5L8 10.8L4.5 13.5Z",
    ],
  },
  {
    id: "tag",
    label: "Etiqueta",
    category: "objects",
    paths: [
      "M3 3H7.8L13.2 8.4L8.4 13.2L3 7.8Z",
      "M5.4 6a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z",
    ],
  },
  {
    id: "credit_card",
    label: "Cartão / finanças",
    category: "objects",
    paths: [
      "M3.2 4.2H12.8a1.2 1.2 0 0 1 1.2 1.2V10.6a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1.2 0 0 1 -1.2 -1.2V5.4a1.2 1.2 0 0 1 1.2 -1.2Z",
      "M2 7H14",
    ],
  },
  {
    id: "mail",
    label: "E-mail / correio",
    category: "objects",
    paths: [
      "M3.2 3.8H12.8a1.2 1.2 0 0 1 1.2 1.2V11a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1.2 0 0 1 -1.2 -1.2V5a1.2 1.2 0 0 1 1.2 -1.2Z",
      "M2.4 5L8 8.8L13.6 5",
    ],
  },
  {
    id: "inbox",
    label: "Caixa de entrada",
    category: "objects",
    paths: [
      "M2.5 9.2L4.2 3.4H11.8L13.5 9.2V12.6H2.5Z",
      "M2.5 9.2H5.8L6.6 10.6H9.4L10.2 9.2H13.5",
    ],
  },
  {
    id: "box",
    label: "Pacote / caixa",
    category: "objects",
    paths: [
      "M8 2.2L13.2 5V11L8 13.8L2.8 11V5Z",
      "M2.8 5L8 7.8L13.2 5",
      "M8 7.8V13.8",
    ],
  },
  {
    id: "pencil",
    label: "Lápis / escrita",
    category: "objects",
    paths: [
      "M11.2 2.8L13.2 4.8L5.4 12.6L2.8 13.2L3.4 10.6Z",
      "M9.6 4.4L11.6 6.4",
    ],
  },
  {
    id: "briefcase",
    label: "Maleta / trabalho",
    category: "objects",
    paths: [
      "M3.2 5.4H12.8a1.2 1.2 0 0 1 1.2 1.2V12a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1.2 0 0 1 -1.2 -1.2V6.6a1.2 1.2 0 0 1 1.2 -1.2Z",
      "M6 5.4V3.8a1 1 0 0 1 1 -1H9a1 1 0 0 1 1 1V5.4",
    ],
  },
  {
    id: "lock",
    label: "Cadeado / segurança",
    category: "objects",
    paths: [
      "M4 7.4H12a1 1 0 0 1 1 1V12.4a1 1 0 0 1 -1 1H4a1 1 0 0 1 -1 -1V8.4a1 1 0 0 1 1 -1Z",
      "M5.4 7.4V5.2a2.6 2.6 0 0 1 5.2 0V7.4",
    ],
  },
  {
    id: "shield",
    label: "Escudo / proteção",
    category: "objects",
    paths: [
      "M8 2.4L13 4.4V7.8c0 3.2 -2.1 5 -5 5.8c-2.9 -0.8 -5 -2.6 -5 -5.8V4.4Z",
    ],
  },
  {
    id: "wrench",
    label: "Chave / ferramenta",
    category: "objects",
    paths: [
      "M10.4 3a3.2 3.2 0 0 0 -3.2 4.3L3 11.5a1.2 1.2 0 0 0 1.7 1.7L8.9 9a3.2 3.2 0 0 0 4.3 -3.2l-1.9 1.9l-1.6 -1.6l1.9 -1.9A3.2 3.2 0 0 0 10.4 3Z",
    ],
  },
  {
    id: "flask",
    label: "Frasco / experimento",
    category: "objects",
    paths: [
      "M6.2 2.6H9.8",
      "M7 2.6V6.2L3.4 12.2a1 1 0 0 0 0.8 1.5H11.8a1 1 0 0 0 0.8 -1.5L9 6.2V2.6",
      "M5.2 10.2H10.8",
    ],
  },
  {
    id: "dna",
    label: "DNA / ciência",
    category: "objects",
    paths: [
      "M4.5 2.4c0 3.4 7 3.4 7 5.6s-7 2.2 -7 5.6",
      "M11.5 2.4c0 3.4 -7 3.4 -7 5.6s7 2.2 7 5.6",
      "M5.4 4.2H10.6",
      "M5.4 11.8H10.6",
    ],
  },
  {
    id: "pill",
    label: "Cápsula / remédio",
    category: "objects",
    paths: [
      "M6.6 12.8l6.2 -6.2a2.4 2.4 0 0 0 -3.4 -3.4L3.2 9.4a2.4 2.4 0 0 0 3.4 3.4Z",
      "M6.3 6.3L9.7 9.7",
    ],
  },
  {
    id: "first_aid",
    label: "Primeiros socorros",
    category: "objects",
    paths: [
      "M3.2 5.4H12.8a1.2 1.2 0 0 1 1.2 1.2V12a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1.2 0 0 1 -1.2 -1.2V6.6a1.2 1.2 0 0 1 1.2 -1.2Z",
      "M6 5.4V3.8H10V5.4",
      "M8 7.5V11.1",
      "M6.2 9.3H9.8",
    ],
  },
  {
    id: "cart",
    label: "Carrinho / compras",
    category: "objects",
    paths: [
      "M2 3H3.8L5.4 10.2H12.2L13.6 5.2H4.3",
      "M5.4 12.6a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0Z",
      "M10.4 12.6a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0Z",
    ],
  },

  // Tecnologia (18)
  {
    id: "power",
    label: "Energia / máquina",
    category: "tech",
    paths: [
      "M8 2.2L8 7.5",
      "M4.6 4.4a5.2 5.2 0 1 0 6.8 0",
    ],
  },
  {
    id: "terminal",
    label: "Terminal",
    category: "tech",
    paths: [
      "M3.2 3H12.8a1.2 1.2 0 0 1 1.2 1.2V11.8a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1.2 0 0 1 -1.2 -1.2V4.2a1.2 1.2 0 0 1 1.2 -1.2Z",
      "M4.8 6.4L6.8 8.2L4.8 10",
      "M8.2 10H11.2",
    ],
  },
  {
    id: "code",
    label: "Código",
    category: "tech",
    paths: [
      "M5.4 5.2L2.4 8L5.4 10.8",
      "M10.6 5.2L13.6 8L10.6 10.8",
      "M9.1 4L6.9 12",
    ],
  },
  {
    id: "cpu",
    label: "Processador / chip",
    category: "tech",
    paths: [
      "M4.8 4.8H11.2V11.2H4.8Z",
      "M6.8 6.8H9.2V9.2H6.8Z",
      "M6.5 2.5V4.8",
      "M9.5 2.5V4.8",
      "M6.5 11.2V13.5",
      "M9.5 11.2V13.5",
      "M2.5 6.5H4.8",
      "M2.5 9.5H4.8",
      "M11.2 6.5H13.5",
      "M11.2 9.5H13.5",
    ],
  },
  {
    id: "database",
    label: "Banco de dados",
    category: "tech",
    paths: [
      "M3.5 4.8a4.5 1.8 0 1 0 9 0a4.5 1.8 0 1 0 -9 0Z",
      "M3.5 4.8V11.2a4.5 1.8 0 0 0 9 0V4.8",
      "M3.5 8a4.5 1.8 0 0 0 9 0",
    ],
  },
  {
    id: "server",
    label: "Servidor",
    category: "tech",
    paths: [
      "M2.5 3.2H13.5V7H2.5Z",
      "M2.5 9H13.5V12.8H2.5Z",
      "M4.6 5.1H5.2",
      "M4.6 10.9H5.2",
    ],
  },
  {
    id: "laptop",
    label: "Notebook",
    category: "tech",
    paths: [
      "M3.6 3.5H12.4V10H3.6Z",
      "M2 12.2H14",
    ],
  },
  {
    id: "monitor",
    label: "Monitor",
    category: "tech",
    paths: [
      "M2.5 3H13.5V10H2.5Z",
      "M8 10V13",
      "M5.5 13H10.5",
    ],
  },
  {
    id: "smartphone",
    label: "Celular",
    category: "tech",
    paths: [
      "M5.2 2.4H10.8a1 1 0 0 1 1 1V12.6a1 1 0 0 1 -1 1H5.2a1 1 0 0 1 -1 -1V3.4a1 1 0 0 1 1 -1Z",
      "M7.2 11.4H8.8",
    ],
  },
  {
    id: "watch",
    label: "Relógio inteligente",
    category: "tech",
    paths: [
      "M4.8 4.8H11.2a1 1 0 0 1 1 1V10.2a1 1 0 0 1 -1 1H4.8a1 1 0 0 1 -1 -1V5.8a1 1 0 0 1 1 -1Z",
      "M6 4.8L6.4 2.4H9.6L10 4.8",
      "M6 11.2L6.4 13.6H9.6L10 11.2",
    ],
  },
  {
    id: "headphones",
    label: "Fones de ouvido",
    category: "tech",
    paths: [
      "M3 10.5V8a5 5 0 0 1 10 0v2.5",
      "M3 8.8h1.5a1 1 0 0 1 1 1V12a1 1 0 0 1 -1 1H4a1 1 0 0 1 -1 -1Z",
      "M13 8.8h-1.5a1 1 0 0 0 -1 1V12a1 1 0 0 0 1 1h0.5a1 1 0 0 0 1 -1Z",
    ],
  },
  {
    id: "mic",
    label: "Microfone",
    category: "tech",
    paths: [
      "M6.2 4.3a1.8 1.8 0 0 1 3.6 0v3.4a1.8 1.8 0 0 1 -3.6 0Z",
      "M4.2 7.5a3.8 3.8 0 0 0 7.6 0",
      "M8 11.3V13.6",
      "M6 13.6H10",
    ],
  },
  {
    id: "camera",
    label: "Câmera",
    category: "tech",
    paths: [
      "M2.5 5.2H5L6 3.5H10L11 5.2H13.5V12.4H2.5Z",
      "M6 8.8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z",
    ],
  },
  {
    id: "wifi",
    label: "Sinal / rede",
    category: "tech",
    paths: [
      "M2.6 6a7.8 7.8 0 0 1 10.8 0",
      "M4.6 8.6a4.9 4.9 0 0 1 6.8 0",
      "M6.6 11.1a2 2 0 0 1 2.8 0",
      "M7.6 13.2H8.4",
    ],
  },
  {
    id: "bluetooth",
    label: "Bluetooth",
    category: "tech",
    paths: [
      "M5 5.2L11 10.4L8 13V3L11 5.6L5 10.8",
    ],
  },
  {
    id: "router",
    label: "Roteador",
    category: "tech",
    paths: [
      "M2.5 9.2H13.5V13H2.5Z",
      "M5 9.2V5.2",
      "M11 9.2V5.2",
      "M3.8 4.4a1.8 1.8 0 0 1 2.4 0",
      "M9.8 4.4a1.8 1.8 0 0 1 2.4 0",
    ],
  },
  {
    id: "plug",
    label: "Tomada / integração",
    category: "tech",
    paths: [
      "M6 2.5V5.4",
      "M10 2.5V5.4",
      "M4.5 5.4H11.5V8a3.5 3.5 0 0 1 -7 0Z",
      "M8 11.5V13.8",
    ],
  },
  {
    id: "bug",
    label: "Bug / depuração",
    category: "tech",
    paths: [
      "M5.2 6.8a2.8 2.8 0 0 1 5.6 0v2.8a2.8 2.8 0 0 1 -5.6 0Z",
      "M6.2 4.3L5 2.8",
      "M9.8 4.3L11 2.8",
      "M2.6 6.8H5.2",
      "M2.6 9.4H5.2",
      "M10.8 6.8H13.4",
      "M10.8 9.4H13.4",
    ],
  },

  // Plataformas (12)
  {
    id: "android",
    label: "Android",
    category: "platforms",
    paths: [
      "M4 9.5a4 4 0 0 1 8 0Z",
      "M5.6 4.8L6.6 6.2",
      "M10.4 4.8L9.4 6.2",
      "M6.2 8V8.3",
      "M9.8 8V8.3",
      "M4 11.5H12",
    ],
  },
  {
    id: "apple",
    label: "Apple",
    category: "platforms",
    paths: [
      "M11.8 6.6c-0.8 -0.6 -1.8 -0.5 -2.6 0c-0.7 0.4 -1.6 0.4 -2.4 0c-1.2 -0.6 -2.6 0.1 -3.1 1.5c-0.7 2 0.2 5.2 1.8 5.2c0.6 0 1 -0.4 1.8 -0.4s1.2 0.4 1.8 0.4c1.3 0 2.2 -1.9 2.6 -3.3a2 2 0 0 1 -1.1 -1.8c0 -0.7 0.4 -1.3 1.2 -1.6Z",
      "M8.2 4.4c0.1 -1 0.8 -1.8 1.8 -2c0 1 -0.7 1.9 -1.8 2Z",
    ],
  },
  {
    id: "chrome",
    label: "Chrome",
    category: "platforms",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M5.8 8a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z",
      "M8 5.8H13",
      "M6.1 9.1L3.6 4.8",
      "M9.9 9.1L7.4 13.4",
    ],
  },
  {
    id: "discord",
    label: "Discord",
    category: "platforms",
    paths: [
      "M4.2 4.8c1.1 -0.5 2.4 -0.7 3.8 -0.7s2.7 0.2 3.8 0.7l1.2 5.8c-1.1 0.8 -2.3 1.3 -3.5 1.5l-0.7 -1.2M7.2 10.9l-0.7 1.2c-1.2 -0.2 -2.4 -0.7 -3.5 -1.5Z",
      "M6.1 8.2V8.5",
      "M9.9 8.2V8.5",
    ],
  },
  {
    id: "figma",
    label: "Figma",
    category: "platforms",
    paths: [
      "M6.2 2.6H9.8a1.8 1.8 0 0 1 0 3.6H6.2a1.8 1.8 0 0 1 0 -3.6Z",
      "M8 2.6V9.8",
      "M8 6.2H6.2a1.8 1.8 0 0 0 0 3.6H8",
      "M8 9.8H6.2a1.8 1.8 0 1 0 1.8 1.8Z",
      "M8 8a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z",
    ],
  },
  {
    id: "github",
    label: "GitHub",
    category: "platforms",
    paths: [
      "M6 13.2v-1.6c-1.8 0.4 -2.2 -0.8 -2.2 -0.8c-0.3 -0.7 -0.8 -0.9 -0.8 -0.9c-0.6 -0.4 0.1 -0.4 0.1 -0.4c0.7 0.1 1.1 0.7 1.1 0.7c0.6 1 1.5 0.7 1.9 0.5c0.1 -0.4 0.3 -0.7 0.4 -0.9c-1.6 -0.2 -3.2 -0.8 -3.2 -3.4c0 -0.7 0.3 -1.4 0.7 -1.8c-0.1 -0.2 -0.3 -0.9 0.1 -1.8c0 0 0.6 -0.2 1.9 0.7a6.6 6.6 0 0 1 3.8 0c1.3 -0.9 1.9 -0.7 1.9 -0.7c0.4 0.9 0.2 1.6 0.1 1.8c0.4 0.4 0.7 1.1 0.7 1.8c0 2.6 -1.6 3.2 -3.2 3.4c0.3 0.2 0.5 0.7 0.5 1.4v2",
    ],
  },
  {
    id: "gitlab",
    label: "GitLab",
    category: "platforms",
    paths: [
      "M8 13.2L2.5 9.2L4.2 3.4L6.2 7.2H9.8L11.8 3.4L13.5 9.2Z",
    ],
  },
  {
    id: "linear",
    label: "Linear",
    category: "platforms",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M3.4 5.8L10.2 12.6",
      "M2.8 8.4L7.6 13.2",
      "M5.6 3.4L12.6 10.4",
    ],
  },
  {
    id: "notion",
    label: "Notion",
    category: "platforms",
    paths: [
      "M3.2 2.8H12.8V13.2H3.2Z",
      "M5.5 10.6V5.4L10.5 10.6V5.4",
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    category: "platforms",
    paths: [
      "M8 2.4a2.3 2.3 0 0 1 2.2 1.6l2.4 1.4a2.3 2.3 0 0 1 0.2 3.8l-0.2 2.6a2.3 2.3 0 0 1 -3.3 1.4l-2.6 0.4a2.3 2.3 0 0 1 -3.1 -2.2l-0.8 -2.5a2.3 2.3 0 0 1 1.4 -3.5l1.5 -2.2A2.3 2.3 0 0 1 8 2.4Z",
      "M8 5.8L9.9 6.9V9.1L8 10.2L6.1 9.1V6.9Z",
    ],
  },
  {
    id: "claude",
    label: "Claude / IA",
    category: "platforms",
    paths: [
      "M8 2.2V13.8",
      "M2.2 8H13.8",
      "M3.9 3.9L12.1 12.1",
      "M12.1 3.9L3.9 12.1",
    ],
  },
  {
    id: "slack",
    label: "Slack",
    category: "platforms",
    paths: [
      "M6.4 2.6V6.4H2.6",
      "M9.6 2.6V6.4H13.4",
      "M6.4 13.4V9.6H2.6",
      "M9.6 13.4V9.6H13.4",
    ],
  },

  // Interface (12)
  {
    id: "chart_bar",
    label: "Gráfico de barras",
    category: "interface",
    paths: [
      "M3.8 13V9.5",
      "M8 13V3.2",
      "M12.2 13V6.5",
    ],
  },
  {
    id: "chart_pie",
    label: "Gráfico de pizza",
    category: "interface",
    paths: [
      "M13.3 9.2a5.4 5.4 0 1 1 -5.9 -6.6V8Z",
      "M10.2 2.6a4.8 4.8 0 0 1 3.2 3.2H10.2Z",
    ],
  },
  {
    id: "gauge",
    label: "Medidor / desempenho",
    category: "interface",
    paths: [
      "M2.8 11.4a5.5 5.5 0 1 1 10.4 0",
      "M8 10.4L10.6 6.8",
      "M7 10.4a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
    ],
  },
  {
    id: "chat",
    label: "Conversa / chat",
    category: "interface",
    paths: [
      "M3.5 3.4H12.5a1.2 1.2 0 0 1 1.2 1.2V10.2a1.2 1.2 0 0 1 -1.2 1.2H6.4L3.2 13.6V11.4a1.2 1.2 0 0 1 -0.9 -1.2V4.6a1.2 1.2 0 0 1 1.2 -1.2Z",
    ],
  },
  {
    id: "quote",
    label: "Citação / aspas",
    category: "interface",
    paths: [
      "M3.2 7.5H6.5V11H3.5V7.5c0 -2 1.2 -3.4 2.8 -3.8",
      "M9.5 7.5H12.8V11H9.8V7.5c0 -2 1.2 -3.4 2.8 -3.8",
    ],
  },
  {
    id: "checklist",
    label: "Lista de verificação",
    category: "interface",
    paths: [
      "M2.8 4.5L3.8 5.5L5.8 3.5",
      "M7.6 4.5H13.2",
      "M2.8 8L3.8 9L5.8 7",
      "M7.6 8H13.2",
      "M2.8 11.5L3.8 12.5L5.8 10.5",
      "M7.6 11.5H13.2",
    ],
  },
  {
    id: "calendar",
    label: "Calendário",
    category: "interface",
    paths: [
      "M3.2 4H12.8a1 1 0 0 1 1 1V12.5a1 1 0 0 1 -1 1H3.2a1 1 0 0 1 -1 -1V5a1 1 0 0 1 1 -1Z",
      "M5.6 2.5V4",
      "M10.4 2.5V4",
      "M2.2 7H13.8",
    ],
  },
  {
    id: "settings",
    label: "Engrenagem / ajustes",
    category: "interface",
    paths: [
      "M6.8 2.4H9.2L9.7 3.9L11.1 4.5L12.5 3.8L13.7 5.8L12.4 6.9V9.1L13.7 10.2L12.5 12.2L11.1 11.5L9.7 12.1L9.2 13.6H6.8L6.3 12.1L4.9 11.5L3.5 12.2L2.3 10.2L3.6 9.1V6.9L2.3 5.8L3.5 3.8L4.9 4.5L6.3 3.9Z",
      "M6.2 8a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z",
    ],
  },
  {
    id: "link",
    label: "Link / conexão",
    category: "interface",
    paths: [
      "M6.6 9.4l2.8 -2.8",
      "M9.5 10.1l-1.4 1.4a2.4 2.4 0 0 1 -3.4 -3.4l1.4 -1.4",
      "M6.5 5.9l1.4 -1.4a2.4 2.4 0 0 1 3.4 3.4l-1.4 1.4",
    ],
  },
  {
    id: "refresh",
    label: "Sincronizar / ciclo",
    category: "interface",
    paths: [
      "M12.5 6.4a4.8 4.8 0 0 0 -8.4 -1.4",
      "M10.4 6.4H13V3.8",
      "M3.5 9.6a4.8 4.8 0 0 0 8.4 1.4",
      "M5.6 9.6H3V12.2",
    ],
  },
  {
    id: "map_pin",
    label: "Localização / pino",
    category: "interface",
    paths: [
      "M12 6.8c0 3 -4 6.7 -4 6.7s-4 -3.7 -4 -6.7a4 4 0 1 1 8 0Z",
      "M6.6 6.8a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z",
    ],
  },
  {
    id: "check_circle",
    label: "Concluído",
    category: "interface",
    paths: [
      "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
      "M5.5 8.1L7.2 9.8L10.6 6.4",
    ],
  },
] as const;

export type ProjectGlyphId = (typeof PROJECT_GLYPHS)[number]["id"];

export interface ProjectGlyph {
  readonly id: ProjectGlyphId;
  readonly label: string;
  readonly category: ProjectGlyphCategoryId;
  readonly paths: readonly string[];
}

export const PROJECT_GLYPH_IDS = PROJECT_GLYPHS.map((glyph) => glyph.id) as readonly ProjectGlyphId[];

export const PERSONAL_PROJECT_GLYPH_ID: ProjectGlyphId = "wave";

/** Os 15 glifos geométricos usados no hash automático de projetos nomeados (mantém hashes estáveis). */
export const NAMED_PROJECT_GLYPH_IDS: readonly Exclude<ProjectGlyphId, "wave">[] = [
  "knot",
  "tile",
  "diamond",
  "benzene",
  "grid",
  "branch",
  "power",
  "hourglass",
  "house",
  "sun",
  "currency",
  "target",
  "cluster",
  "spark",
  "flag",
];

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
