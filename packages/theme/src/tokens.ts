/**
 * Os tokens de cor do design system, na mesma notacao oklch do
 * `apps/web/src/styles/globals.css`.
 *
 * Este arquivo e a fonte da verdade da paleta. O web continua lendo as suas
 * cores das custom properties do CSS — copiar valores a mao entre os dois
 * abriria espaco para divergencia, entao ha um teste em
 * `apps/web/src/styles/theme-tokens.test.ts` que le o globals.css e compara com
 * o que esta aqui.
 *
 * A paleta clara e a "Névoa" do design system Braid
 * (`design system/Névoa e Noite-html/`): a névoa e o chao claro. A escura e a
 * paleta do Hermes: um indigo quase preto, sem a ardosia da noite antiga. O
 * verde-agua e sempre o ponto (`brand`), e a acao principal e sempre o fio
 * tinta (`primary`). Os hexadecimais de referencia estao ao lado de cada token
 * — o oklch e a conversao exata deles, conferida pelo `oklchToCss` daqui.
 */

/** Nomes dos tokens de cor, na ordem em que aparecem no globals.css. */
export interface ColorTokens {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  destructiveForeground: string;
  /**
   * As cores de situacao. Nao tem nota propria: `warning` e o ambar de `meal`
   * e `success` e o verde-agua de `brand`, como na Sintese — a paleta so tem
   * um ambar e um verde-agua, e o papel aqui e outro.
   */
  warning: string;
  success: string;
  border: string;
  /** O fio sutil entre as linhas de uma lista e nas bordas do detalhe: mais firme que `border` para ler sobre o fundo. */
  hairline: string;
  input: string;
  ring: string;
  /**
   * O ponto da marca, em verde-agua: agora, hoje, foco. `brandAccent` e o
   * mesmo ponto em texto pequeno (no claro, mais escuro para dar contraste; no
   * escuro, o hover) e `brandSoft` e o fundo do que esta ativo. Existem
   * separadas de `primary`, que e o fio tinta da acao principal.
   */
  brand: string;
  brandAccent: string;
  brandSoft: string;
  /**
   * Os quatro fios da trança do simbolo, cada um numa cor solida (sem
   * gradiente): a placa (`strandTile`), a névoa, o destaque e a tinta.
   */
  strandTile: string;
  strandNevoa: string;
  strandDestaque: string;
  strandTinta: string;
  /**
   * Cores por tipo de item da tarefa — o mesmo vocabulario do dominio.
   *
   * `meal` chamava-se `food` enquanto a tarefa tinha um tipo so. O valor e o
   * mesmo ambar de sempre; o nome mudou porque o conceito pintado aqui e a
   * refeicao (`MealItem`), e `food` continua existindo como entidade de
   * catalogo — o alimento dentro dela.
   *
   * Os quatro tipos dividem a mesma luminosidade e o mesmo croma, variando so o
   * matiz — a mesma regra das tags. O verde-agua fica de fora: ele e da marca.
   */
  sleep: string;
  training: string;
  meal: string;
  routine: string;
}

/** Luminosidade e croma usados pelas cores de tag, que variam so no matiz. */
export interface TagPalette {
  lightness: number;
  chroma: number;
}

export interface ThemeTokens {
  colors: ColorTokens;
  tag: TagPalette;
  /** Luminosidade e croma das cores por tipo de tarefa de agente; so o matiz muda de um tipo para outro. */
  kind: TagPalette;
}

/**
 * Névoa, o tema claro. O app segue o esquema do sistema e, sem preferencia,
 * abre na Névoa (veja `apps/web/src/app/layout.tsx`).
 */
export const lightTokens: ThemeTokens = {
  colors: {
    background: "oklch(0.967 0.004 214.3)", // #f1f5f6
    foreground: "oklch(0.249 0.022 220.8)", // #152429
    card: "oklch(1 0 0)", // #ffffff
    cardForeground: "oklch(0.249 0.022 220.8)", // #152429
    primary: "oklch(0.341 0.038 220)", // #203d46
    primaryForeground: "oklch(1 0 0)", // #ffffff
    secondary: "oklch(0.941 0.009 222.1)", // #e5edf0
    secondaryForeground: "oklch(0.249 0.022 220.8)", // #152429
    muted: "oklch(0.941 0.009 222.1)", // #e5edf0
    mutedForeground: "oklch(0.512 0.024 220)", // #586a70
    accent: "oklch(0.919 0.011 226)", // #dde6ea
    accentForeground: "oklch(0.249 0.022 220.8)", // #152429
    destructive: "oklch(0.53 0.13 17.8)", // #aa474f
    destructiveForeground: "oklch(1 0 0)", // #ffffff
    warning: "oklch(0.53 0.1 72)", // #8f611e (= meal)
    success: "oklch(0.575 0.089 179.2)", // #2e8a7a (= brand)
    border: "oklch(0.909 0.012 217.5)", // #d9e3e6
    hairline: "oklch(0.82 0.016 218)", // divisores: mais firmes que `border` para ler sobre o fundo Névoa
    // A borda do campo e o que o identifica: 3:1 contra o chao e o cartao.
    input: "oklch(0.64 0.019 222.2)", // #808f95
    ring: "oklch(0.575 0.089 179.2)", // #2e8a7a
    brand: "oklch(0.575 0.089 179.2)", // #2e8a7a
    brandAccent: "oklch(0.5208 0.0853 180.1)", // #1e796b
    brandSoft: "oklch(0.955 0.02 185.5)", // #e2f5f2
    strandTile: "oklch(0.941 0.009 222.1)", // #e5edf0
    strandNevoa: "oklch(0.805 0.028 219.8)", // #acc4cc
    strandDestaque: "oklch(0.641 0.094 182.3)", // #3c9f91
    strandTinta: "oklch(0.341 0.038 220)", // #203d46
    sleep: "oklch(0.531 0.099 287.5)", // #6962a2
    training: "oklch(0.529 0.099 134.8)", // #52783b
    meal: "oklch(0.53 0.1 72)", // #8f611e
    routine: "oklch(0.529 0.0995 231.7)", // #19759b
  },
  tag: { lightness: 0.53, chroma: 0.09 },
  kind: { lightness: 0.53, chroma: 0.1 },
};

/**
 * Hermes, o tema escuro: um indigo quase preto, texto em cinza-lavanda, titulos
 * em marfim quente (a "neve", #ece8df) e o ponto em verde-azulado. Referencia: o painel do Hermes.
 */
export const darkTokens: ThemeTokens = {
  colors: {
    background: "oklch(0.2089 0.0177 284.76)", // #171720
    foreground: "oklch(0.932 0.013 86.8)", // #ece8df
    card: "oklch(0.2396 0.023 280.79)", // #1d1e2a
    cardForeground: "oklch(0.932 0.013 86.8)", // #ece8df
    primary: "oklch(0.932 0.013 86.8)", // #ece8df
    primaryForeground: "oklch(0.2396 0.023 280.79)", // #1d1e2a
    secondary: "oklch(0.2591 0.0249 274.44)", // #202330
    secondaryForeground: "oklch(0.932 0.013 86.8)", // #ece8df
    muted: "oklch(0.2591 0.0249 274.44)", // #202330
    mutedForeground: "oklch(0.7351 0.0526 276.4)", // #a0a7cb
    accent: "oklch(0.3105 0.0364 275.35)", // #2b2f43
    accentForeground: "oklch(0.932 0.013 86.8)", // #ece8df
    // O texto por cima do destrutivo e o proprio fundo: o rosa e claro demais
    // para carregar branco.
    destructive: "oklch(0.8 0.111 17.7)", // #fda0a3
    destructiveForeground: "oklch(0.2396 0.023 280.79)", // #1d1e2a
    warning: "oklch(0.801 0.09 72.5)", // #e2b57c (= meal)
    success: "oklch(0.6965 0.1212 187.82)", // #00b5ab (= brand)
    border: "oklch(0.3299 0.0284 279.15)", // #323444
    hairline: "oklch(0.302 0.027 278.7)", // #2b2d3c
    input: "oklch(0.53 0.0325 275.54)", // #666b7f
    ring: "oklch(0.6965 0.1212 187.82)", // #00b5ab
    brand: "oklch(0.6965 0.1212 187.82)", // #00b5ab
    brandAccent: "oklch(0.775 0.1244 187.69)", // #34cfc4
    brandSoft: "oklch(0.3257 0.0435 199.9)", // #143b3d
    strandTile: "oklch(0.2396 0.023 280.79)", // #1d1e2a
    strandNevoa: "oklch(0.5424 0.0397 274.43)", // #686e87
    strandDestaque: "oklch(0.6965 0.1212 187.82)", // #00b5ab
    strandTinta: "oklch(0.932 0.013 86.8)", // #ece8df
    sleep: "oklch(0.8 0.09 287.8)", // #bab5f5
    training: "oklch(0.8 0.09 134.7)", // #a5cb90
    meal: "oklch(0.801 0.09 72.5)", // #e2b57c
    routine: "oklch(0.799 0.09 232.5)", // #80c8ee
  },
  tag: { lightness: 0.8, chroma: 0.08 },
  kind: { lightness: 0.8, chroma: 0.095 },
};

/**
 * Preto, o tema escuro de fundo puro: o mesmo texto frio e o mesmo verde-agua do
 * Hermes, sobre `#000000` (a tela OLED apagada) com cartoes um degrau acima.
 * Os valores vem da especificacao da Linha Pura
 * (`lista-tarefas-uma-linha.html`, tema `preto`): fundo, cartao, texto, bordas e
 * as quatro cores de situacao. Tudo o que ela nao define foi derivado do mesmo
 * indigo neutro (matiz ~285): `accent`, `input`, `strandNevoa` e o texto sobre o
 * destrutivo. `sleep`, `training` e `routine` repetem o Hermes, ja que a
 * luminosidade e o croma por tipo sao os mesmos; `meal` e o ambar de `warning`.
 * `input` fica a 3:1 do fundo e do cartao.
 */
export const blackTokens: ThemeTokens = {
  colors: {
    background: "oklch(0 0 0)", // #000000
    foreground: "oklch(0.965 0.004 286.32)", // #f3f3f6
    card: "oklch(0.151 0.0064 285.61)", // #0b0b0e
    cardForeground: "oklch(0.965 0.004 286.32)", // #f3f3f6
    primary: "oklch(0.965 0.004 286.32)", // #f3f3f6
    primaryForeground: "oklch(0.151 0.0064 285.61)", // #0b0b0e
    secondary: "oklch(0.1931 0.008 285.63)", // #141418
    secondaryForeground: "oklch(0.965 0.004 286.32)", // #f3f3f6
    muted: "oklch(0.1931 0.008 285.63)", // #141418
    mutedForeground: "oklch(0.6699 0.0191 282.36)", // #9394a1
    accent: "oklch(0.2338 0.0134 285.32)", // #1d1d24 (derivado)
    accentForeground: "oklch(0.965 0.004 286.32)", // #f3f3f6
    destructive: "oklch(0.7479 0.1303 15.36)", // #f48992
    destructiveForeground: "oklch(0.151 0.0064 285.61)", // #0b0b0e
    warning: "oklch(0.8125 0.1144 77.27)", // #ebb868 (= meal)
    success: "oklch(0.7422 0.1217 185.38)", // #2dc4b6 (= brand)
    border: "oklch(0.2587 0.0112 285.59)", // #232329
    hairline: "oklch(0.2248 0.0116 285.43)", // #1b1b21
    input: "oklch(0.5179 0.022 282.36)", // #666775 (derivado, 3:1 contra o fundo)
    ring: "oklch(0.7422 0.1217 185.38)", // #2dc4b6
    brand: "oklch(0.7422 0.1217 185.38)", // #2dc4b6
    brandAccent: "oklch(0.8048 0.1247 185.9)", // #44d9cb
    brandSoft: "oklch(0.2459 0.0348 185.78)", // #092623
    strandTile: "oklch(0.151 0.0064 285.61)", // #0b0b0e
    strandNevoa: "oklch(0.4825 0.0224 282.28)", // #5c5d6b (derivado)
    strandDestaque: "oklch(0.7422 0.1217 185.38)", // #2dc4b6
    strandTinta: "oklch(0.965 0.004 286.32)", // #f3f3f6
    sleep: "oklch(0.8 0.09 287.8)", // #bab5f5
    training: "oklch(0.8 0.09 134.7)", // #a5cb90
    meal: "oklch(0.8125 0.1144 77.27)", // #ebb868
    routine: "oklch(0.7613 0.1108 249.09)", // #78b7f5
  },
  tag: { lightness: 0.8, chroma: 0.08 },
  kind: { lightness: 0.8, chroma: 0.095 },
};

/** `--radius: 0.875rem` do globals.css, em pixels: o raio do cartao. */
export const RADIUS = 14;

/**
 * A escala de raio da Sintese, em pixels: `xs` nas tags e selos, `sm` nos
 * botoes e campos, `lg` nos cartoes e `xl` nos paineis e dialogos. A pilula
 * (`full`) fica para escolhas.
 */
export const radii = {
  xs: 5,
  sm: 8,
  md: 10,
  lg: RADIUS,
  xl: 18,
  "2xl": 22,
  full: 999,
} as const;
