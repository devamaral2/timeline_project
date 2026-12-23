/**
 * A tela de um artefato em JSON (ADR 0074): o servidor monta, e cada aplicacao tem um tradutor que a desenha com os
 * proprios componentes (React, Compose, QML). Os blocos sao a gramatica visual dos artefatos, e so ela: um bloco novo
 * nasce aqui e ganha desenho nos tres. Texto e numero ja vem formatados; a cor e o nome de um token, nunca um valor.
 */

/** `type` e o matiz do proprio artefato (`ArtifactView.hue`); os outros sao tokens do tema. */
export type ViewColor =
  | "type"
  | "brand"
  | "sleep"
  | "routine"
  | "warning"
  | "danger"
  | "faint"
  | "ink"
  | "macro-protein"
  | "macro-carbs"
  | "macro-fat";

/** Um valor com a unidade miuda: `[{ value: "7", unit: "h" }, { value: "02", unit: "min" }]`. */
export type ViewAmount = { value: string; unit?: string }[];

/** Todo bloco pode trazer `say`: o que o leitor de tela diz, e o texto que o app que nao conhece o bloco mostra. */
interface BlockBase {
  say?: string;
}

export interface TitleBlock extends BlockBase {
  type: "title";
  text: string;
  size: "md" | "lg";
}

/** O numero principal e, ao lado, o segundo. `lg` e o da refeicao e do treino; `md`, o do sono e do relogio. */
export interface FiguresBlock extends BlockBase {
  type: "figures";
  size: "md" | "lg";
  main: { label: string; amount: ViewAmount };
  side?: { label: string; amount: ViewAmount; say?: string };
}

/** A barra fina, de 0 a 100; com `label` e `value`, eles vao em cima dela. */
export interface ProgressBlock extends BlockBase {
  type: "progress";
  label?: string;
  value?: string;
  percent: number;
  color: ViewColor;
}

/** De 2 a 4 numeros numa faixa com moldura. */
export interface StatsBlock extends BlockBase {
  type: "stats";
  items: { value: string; label: string; hint?: string; tone?: "good" | "warn" | "bad" }[];
}

/** As partes de um todo: a barra dividida e, embaixo, cada parte em linha ou em coluna. */
export interface PartsBlock extends BlockBase {
  type: "parts";
  layout: "rows" | "columns";
  bar: "thin" | "thick" | "none";
  /** Linhas mais baixas, para muitas partes. */
  dense?: boolean;
  items: { label: string; weight: number; color: ViewColor; amount: ViewAmount; share?: string; pill?: string; say?: string }[];
}

/** Nome a esquerda e medida a direita. */
export interface FactsBlock extends BlockBase {
  type: "facts";
  dense?: boolean;
  items: { label: string; value: string; aside?: string; asideFirst?: boolean; pill?: string }[];
}

/** Uma lista de itens com o numero a direita; com `detail`, o item abre. */
export interface RowsBlock extends BlockBase {
  type: "rows";
  /** `lg`: o titulo mais forte e o espaco da seta, como a lista de treinos. */
  size: "md" | "lg";
  items: {
    title: string;
    note?: string;
    amount?: ViewAmount;
    amountSay?: string;
    detail?: { title: string; note: string; chips: string[] }[];
  }[];
}

/** Pares curtos, como os ingredientes de uma receita. */
export interface PairsBlock extends BlockBase {
  type: "pairs";
  items: { label: string; value: string }[];
}

export interface StepsBlock extends BlockBase {
  type: "steps";
  items: string[];
}

/** A tabela em mono: a primeira coluna nomeia a linha; `bar` (0 a 100) desenha a barra ao lado dela. */
export interface TableBlock extends BlockBase {
  type: "table";
  /** Colunas com mais espaco entre si: as tabelas dos tipos da pessoa e do chat. */
  roomy?: boolean;
  columns: { label: string; hint?: string; strong?: boolean }[];
  rows: { cells: (string | null)[]; bar?: number; faded?: boolean }[];
}

/** Onde a media cai entre o minimo e o maximo (`position`, 0 a 100). */
export interface RangesBlock extends BlockBase {
  type: "ranges";
  items: { label: string; value: string; min: string; max: string; position: number }[];
}

/** Uma nota em segmentos (3,6 de 5). */
export interface ScaleBlock extends BlockBase {
  type: "scale";
  max: number;
  items: { label: string; value: string; amount: number }[];
}

/** Um trajeto ja projetado na caixa `width` x `height`. */
export interface RouteBlock extends BlockBase {
  type: "route";
  width: number;
  height: number;
  points: [number, number][];
}

/** Barras em pe, uma por item, com o valor escrito em cima. */
export interface BarsBlock extends BlockBase {
  type: "bars";
  items: { label: string; value: number; text: string }[];
  goal?: { value: number; text: string };
}

/** Uma tendencia no tempo. */
export interface LineBlock extends BlockBase {
  type: "line";
  items: { label: string; value: number; text: string }[];
  goal?: { value: number; text: string };
}

/** `body` e texto corrido; `foot`, a observacao no fim. */
export interface TextBlock extends BlockBase {
  type: "text";
  text: string;
  style: "body" | "foot" | "meta";
}

export interface StatusBlock extends BlockBase {
  type: "status";
  text: string;
  tone: "pending" | "error" | "info";
}

/**
 * Um grupo com titulo: `rule` leva o fio depois do nome; `list`, a contagem; `head`, o selo; `sub` e o titulo miudo
 * dentro de outro grupo.
 */
export interface SectionBlock extends BlockBase {
  type: "section";
  style: "rule" | "list" | "head" | "sub";
  title: string;
  count?: number;
  badge?: string;
  children: ViewBlock[];
}

/** Um grupo sem titulo visivel; `label` o nomeia para o leitor de tela. */
export interface GroupBlock extends BlockBase {
  type: "group";
  label?: string;
  children: ViewBlock[];
}

export type ViewBlock =
  | TitleBlock
  | FiguresBlock
  | ProgressBlock
  | StatsBlock
  | PartsBlock
  | FactsBlock
  | RowsBlock
  | PairsBlock
  | StepsBlock
  | TableBlock
  | RangesBlock
  | ScaleBlock
  | RouteBlock
  | BarsBlock
  | LineBlock
  | TextBlock
  | StatusBlock
  | SectionBlock
  | GroupBlock;

export interface ArtifactView {
  /** A versao do formato: muda so quando um bloco que existe muda de sentido. */
  version: 1;
  /** O matiz do artefato, para a cor `type`; ausente, a da marca. */
  hue?: number;
  /** `loose`: secoes mais afastadas, como o treino do relogio. */
  spacing: "regular" | "loose";
  blocks: ViewBlock[];
}
