import type { ArtifactView, CustomArtifactDefinition, CustomField, CustomListField, CustomScalar, CustomScalarField, CustomValues, LayoutBlock, LayoutValue, ViewAmount, ViewBlock, ViewColor } from "@repo/contracts";
import { weekday } from "@repo/timeline";
import { durationAmount, formatMinutes, MONTHS } from "./format";

const isList = (field: CustomField | undefined): field is CustomListField => field?.type === "list";
const fieldOf = (fields: readonly CustomField[], key: string): CustomField | undefined => fields.find((field) => field.key === key);

const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** As unidades de dinheiro: vem antes do numero, sempre com os centavos ("R$ 287,40"). */
export const CURRENCY_UNITS = new Set(["R$", "US$", "$", "€", "£"]);
const isMoney = (field: CustomScalarField): boolean => field.type === "number" && CURRENCY_UNITS.has(field.unit ?? "");

/** Quantas partes tem cor propria; da sexta em diante as menores viram "Outros". */
const PART_COUNT = 5;
/** O matiz da marca, que e o da cor `type` onde nao ha tipo (o chat). */
export const BRAND_HUE = 185;
/** As cores fixas das partes, com o matiz delas nos tres temas (`@repo/theme`; o das gorduras, no globals.css). */
const PART_HUES: readonly [ViewColor, number[]][] = [["routine", [231.7, 249.09]], ["brand", [179.2, 187.82]], ["warning", [72, 77.27]], ["sleep", [287.5, 287.8]], ["macro-fat", [340]]];

/**
 * As cores das partes, em ordem fixa: a do tipo e as que nao se confundem com ela. A do texto, sem matiz, fica de reserva
 * para quando duas fixas saem, e nenhuma parte repete a cor de outra.
 */
export function partColorsOf(hue: number): ViewColor[] {
  const apart = (other: number) => Math.abs(((hue - other + 540) % 360) - 180);
  return ["type" as const, ...PART_HUES.filter(([, hues]) => hues.every((other) => apart(other) >= 25)).map(([color]) => color), "ink" as const].slice(0, PART_COUNT);
}

type Row = Record<string, CustomScalar>;
/** Um valor do registro pronto para um bloco: o nome, o texto e, quando e medida, o numero. */
type Resolved = { label: string; amount: ViewAmount; text: string; number: number | null };

function dateText(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function resolvedOf(field: CustomScalarField, value: CustomScalar, label = field.label): Resolved {
  if (typeof value === "number") {
    if (field.type === "duration") return { label, amount: durationAmount(value), text: formatMinutes(value), number: value };
    if (isMoney(field)) {
      const price = `${value < 0 ? "-" : ""}${field.unit} ${money.format(Math.abs(value))}`;
      return { label, amount: [{ value: price }], text: price, number: value };
    }
    const text = number.format(value);
    return { label, amount: [{ value: text, ...(field.unit ? { unit: field.unit } : {}) }], text: field.unit ? `${text} ${field.unit}` : text, number: value };
  }
  const text = typeof value === "boolean" ? (value ? "Sim" : "Não") : field.type === "date" ? dateText(value) : value;
  return { label, amount: [{ value: text }], text, number: null };
}

/** Um numero sem unidade nao se explica sozinho: onde o nome do campo nao esta ao lado, ele vai junto ("Tentativas: 3"). */
function selfText({ type, unit }: CustomScalarField, { label, text }: Resolved): string {
  return type === "number" && !unit ? `${label}: ${text}` : text;
}

const present = (value: CustomScalar | undefined): value is CustomScalar => value !== undefined && value !== "";

class Reader {
  constructor(private readonly fields: readonly CustomField[], private readonly values: CustomValues) {}

  list(key: string): { field: CustomListField; rows: Row[] } | null {
    const field = fieldOf(this.fields, key);
    const rows = this.values[key];
    return isList(field) && Array.isArray(rows) && rows.length > 0 ? { field, rows } : null;
  }

  cell(list: CustomListField, row: Row, key: string): Resolved | null {
    const field = fieldOf(list.fields, key) as CustomScalarField | undefined;
    const value = row[key];
    return field && present(value) ? resolvedOf(field, value) : null;
  }

  value(value: LayoutValue): Resolved | null {
    if (typeof value === "string") {
      const field = fieldOf(this.fields, value);
      const found = this.values[value];
      return field && field.type !== "list" && !Array.isArray(found) && present(found) ? resolvedOf(field, found) : null;
    }
    const list = this.list(value.list);
    if (!list) return null;
    if (value.op === "count") return { label: value.label, amount: [{ value: number.format(list.rows.length) }], text: number.format(list.rows.length), number: list.rows.length };
    const field = fieldOf(list.field.fields, value.of) as CustomScalarField | undefined;
    const numbers = list.rows.map((row) => row[value.of]).filter((item): item is number => typeof item === "number");
    if (!field || numbers.length === 0) return null;
    const sum = numbers.reduce((total, item) => total + item, 0);
    const result = { sum, avg: sum / numbers.length, max: Math.max(...numbers), min: Math.min(...numbers) }[value.op];
    return resolvedOf(field, result, value.label);
  }

  resolve(values: readonly LayoutValue[]): Resolved[] {
    return values.flatMap((value) => this.value(value) ?? []);
  }
}

/** Soma as linhas de mesmo nome, da maior para a menor. */
function partsOf(reader: Reader, block: Extract<LayoutBlock, { type: "parts" }>, hue: number): ViewBlock | null {
  const list = reader.list(block.list);
  if (!list) return null;
  const colors = partColorsOf(hue);
  const field = fieldOf(list.field.fields, block.value) as CustomScalarField;
  const totals = new Map<string, number>();
  for (const row of list.rows) {
    const label = reader.cell(list.field, row, block.label)?.text;
    const value = row[block.value];
    if (label && typeof value === "number" && value > 0) totals.set(label, (totals.get(label) ?? 0) + value);
  }
  const sorted = [...totals].sort((a, b) => b[1] - a[1]);
  if (sorted.length === 0) return null;
  const rest = sorted.slice(PART_COUNT).reduce((sum, [, value]) => sum + value, 0);
  const shown: [string, number, ViewColor][] = sorted.slice(0, PART_COUNT).map(([label, value], index) => [label, value, colors[index] ?? "faint"]);
  if (rest > 0) shown.push(["Outros", rest, "faint"]);
  const sum = shown.reduce((total, [, value]) => total + value, 0);
  return {
    type: "parts",
    layout: "rows",
    bar: "thin",
    items: shown.map(([label, value, color]) => ({ label, weight: value, color, amount: [{ value: selfText(field, resolvedOf(field, value)) }], share: `${Math.round((100 * value) / sum)}%` })),
  };
}

function blockOf(reader: Reader, block: LayoutBlock, hue: number): ViewBlock | null {
  switch (block.type) {
    case "figures": {
      const [main, side] = reader.resolve(block.side === undefined ? [block.main] : [block.main, block.side]);
      if (!main) return null;
      return {
        type: "figures",
        size: "md",
        main: { label: main.label, amount: main.amount },
        ...(side ? { side: { label: side.label, amount: side.amount, say: `${side.label}: ${side.text}` } } : {}),
      };
    }
    case "stats": {
      const items = reader.resolve(block.items);
      // Um numero so numa moldura pareceria um botao: sozinho, ele e um fato.
      if (items.length === 1) return { type: "facts", items: items.map(({ label, text }) => ({ label, value: text })) };
      return items.length > 0 ? { type: "stats", items: items.map(({ label, text }) => ({ label, value: text })) } : null;
    }
    case "facts": {
      const items = reader.resolve(block.items);
      return items.length > 0 ? { type: "facts", items: items.map(({ label, text }) => ({ label, value: text })) } : null;
    }
    case "scale": {
      const items = reader.resolve(block.items).filter((item) => item.number !== null);
      return items.length > 0 ? { type: "scale", max: block.max, items: items.map((item) => ({ label: item.label, value: number.format(item.number as number), amount: item.number as number })) } : null;
    }
    case "bars":
    case "line": {
      const list = reader.list(block.list);
      if (!list) return null;
      const items = list.rows.flatMap((row) => {
        const value = reader.cell(list.field, row, block.value);
        const label = reader.cell(list.field, row, block.label);
        return value && value.number !== null && label ? [{ label: label.text, value: value.number, text: value.text }] : [];
      });
      const field = fieldOf(list.field.fields, block.value) as CustomScalarField;
      return items.length > 0 ? { type: block.type, items, ...(block.goal === undefined ? {} : { goal: { value: block.goal, text: resolvedOf(field, block.goal).text } }) } : null;
    }
    case "parts":
      return partsOf(reader, block, hue);
    case "rows": {
      const list = reader.list(block.list);
      if (!list) return null;
      const items = list.rows.flatMap((row) => {
        const title = reader.cell(list.field, row, block.name)?.text;
        if (!title) return [];
        const note = (block.notes ?? []).flatMap((key) => {
          const cell = reader.cell(list.field, row, key);
          return cell ? selfText(fieldOf(list.field.fields, key) as CustomScalarField, cell) : [];
        }).join(" · ");
        const value = block.value === undefined ? null : reader.cell(list.field, row, block.value);
        return [{ title, ...(note ? { note } : {}), ...(value ? { amount: value.amount, amountSay: `${value.label}: ${value.text}` } : {}) }];
      });
      return items.length > 0 ? { type: "rows", size: "md", items } : null;
    }
    case "table": {
      const list = reader.list(block.list);
      if (!list) return null;
      const columns = block.columns.map((key) => fieldOf(list.field.fields, key) as CustomScalarField);
      const longest = block.bar === undefined ? 0 : Math.max(0, ...list.rows.map((row) => Number(row[block.bar as string] ?? 0)));
      return {
        type: "table",
        roomy: true,
        // A unidade vai no cabecalho: nas celulas, so o numero.
        columns: columns.map((field, index) => ({ label: field.unit ? `${field.label} (${field.unit})` : field.label, ...(index === 1 ? { strong: true } : {}) })),
        rows: list.rows.map((row) => ({
          cells: block.columns.map((key, index) => {
            const cell = reader.cell(list.field, row, key);
            if (!cell) return null;
            const column = columns[index];
            return cell.number !== null && column?.type === "number" ? (isMoney(column) ? money : number).format(cell.number) : cell.text;
          }),
          ...(longest > 0 ? { bar: Math.max(0, Math.round((100 * Number(row[block.bar as string] ?? 0)) / longest)) } : {}),
        })),
      };
    }
    case "text": {
      const text = reader.value(block.field)?.text;
      return text ? { type: "text", style: "body", text } : null;
    }
    default:
      return null;
  }
}

/**
 * "Segunda, 21 de dezembro": o primeiro campo de data abre a tela, como no sono e no treino do relogio. A data que nao e a do
 * registro diz o que e: "Vencimento: quinta, 10 de dezembro".
 */
function titleOf(fields: readonly CustomField[], values: CustomValues): ViewBlock[] {
  const date = fields.find((field) => field.type === "date" && typeof values[field.key] === "string");
  const key = date ? (values[date.key] as string) : null;
  if (!key) return [];
  const [, month, day] = key.split("-").map(Number) as [number, number, number];
  const text = `${weekday(key).replace("-feira", "")}, ${day} de ${MONTHS[month - 1]}`;
  const label = date?.label.trim() ?? "";
  return [{ type: "title", size: "md", text: /^(data|dia)$/i.test(label) ? text : `${label}: ${text.toLowerCase()}` }];
}

/**
 * Junta o layout de um tipo da pessoa com os valores de um registro. O que nao foi preenchido nao aparece: um bloco sem
 * valor some com o titulo dele. O desenho e o do sono e do treino do relogio: a data, o numero principal e as secoes.
 */
export function customArtifactView(definition: Pick<CustomArtifactDefinition, "hue" | "fields" | "layout">, values: CustomValues): ArtifactView {
  const reader = new Reader(definition.fields, values);
  const lead: ViewBlock[] = titleOf(definition.fields, values);
  const sections: ViewBlock[] = [];
  for (const block of definition.layout) {
    const drawn = blockOf(reader, block, definition.hue);
    if (!drawn) continue;
    if (block.title) {
      sections.push(
        drawn.type === "rows"
          ? { type: "section", style: "list", title: block.title, count: drawn.items.length, children: [drawn] }
          : { type: "section", style: "rule", title: block.title, children: [drawn] },
      );
    } else if (sections.length === 0) lead.push(drawn);
    else sections.push(drawn);
  }
  return { version: 1, spacing: "loose", hue: definition.hue, blocks: [...(lead.length > 0 ? [{ type: "group", children: lead } satisfies ViewBlock] : []), ...sections] };
}
