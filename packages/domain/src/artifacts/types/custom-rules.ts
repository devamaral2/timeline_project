import type { CustomArtifactDefinition, CustomArtifactIcon, CustomField, CustomListField, CustomScalarField, CustomValues, LayoutBlock, LayoutValue } from "@repo/contracts";

/** Os tetos de um tipo e de um registro: cabem numa tela e numa leitura. */
export const CUSTOM_LIMITS = { name: 40, label: 40, fields: 20, lists: 4, blocks: 12, items: 8, columns: 5, options: 20, rows: 200, text: 4000 } as const;

export const CUSTOM_ARTIFACT_ICONS = [
  "activity", "book", "calendar", "camera", "car", "chart", "coffee", "dumbbell", "flag",
  "heart", "home", "leaf", "map", "mountain", "music", "paw", "star", "wallet",
] as const satisfies readonly CustomArtifactIcon[];

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const SCALARS = new Set(["text", "number", "duration", "date", "choice", "boolean"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isNumeric = (field: CustomField | undefined): field is CustomScalarField => field?.type === "number" || field?.type === "duration";
const isList = (field: CustomField | undefined): field is CustomListField => field?.type === "list";
const fieldOf = (fields: readonly CustomField[], key: string): CustomField | undefined => fields.find((field) => field.key === key);

/** "Consumo (kWh)", "Dor (0 a 10)": a tela ja mostra a unidade ao lado do numero e a escala nas marcas. */
const bracketed = (label: unknown): string | null => {
  const found = typeof label === "string" ? /\s*(\([^()]*\))\s*$/.exec(label) : null;
  return found ? `tire "${found[1]}" do nome: a unidade vai em unit e a escala em max` : null;
};

/** Simbolos de unidade: sozinhos como nome, o numero nao diz o que mede. Os que tambem sao palavra ("bar", "pa") ficam de fora. */
const UNITS = new Set([
  "r$", "us$", "$", "€", "£", "%", "°", "°c", "ºc", "°f", "kg", "g", "mg", "t", "lb", "km", "m", "cm", "mm", "m²", "m2", "m³", "m3", "ha",
  "l", "ml", "h", "min", "s", "seg", "ms", "kcal", "cal", "kj", "w", "kw", "mw", "wh", "kwh", "mwh", "v", "mah", "hz", "bpm", "rpm", "hpa", "psi",
  "kb", "mb", "gb", "tb", "mbps", "un", "und",
]);
/** "kWh", "R$", "km/h": o nome e so uma unidade. */
const onlyUnit = (label: unknown): string | null => {
  const found = typeof label === "string" ? label.trim() : "";
  return found !== "" && found.toLowerCase().split("/").every((part) => UNITS.has(part.trim())) ? found : null;
};

/** O que ha de errado no nome de um numero. */
function numberNameError(label: unknown, duration: boolean): string | null {
  const unit = onlyUnit(label);
  if (!unit) return bracketed(label);
  const fix = duration ? 'como "Duração"; a duração já sai em horas e minutos' : 'como "Consumo" ou "Peso", e ponha a unidade em unit';
  return `"${unit}" é só uma unidade: dê um nome ao número, ${fix}`;
}

const words = (text: unknown, max: number): text is string => typeof text === "string" && text.trim() !== "" && text.length <= max;

function fieldErrors(fields: readonly CustomField[], path: string, nested: boolean): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const field of fields) {
    const where = `${path}.${field.key}`;
    if (!KEY.test(field.key ?? "")) errors.push(`${where}: a chave usa minúsculas, números e _ e começa com letra`);
    if (seen.has(field.key)) errors.push(`${where}: chave repetida`);
    seen.add(field.key);
    if (!words(field.label, CUSTOM_LIMITS.label)) errors.push(`${where}: falta o nome (até ${CUSTOM_LIMITS.label} letras)`);
    if (field.type === "list") {
      if (nested) errors.push(`${where}: uma lista não guarda outra`);
      else if (!Array.isArray(field.fields) || field.fields.length === 0) errors.push(`${where}: a lista precisa de campos`);
      else errors.push(...fieldErrors(field.fields, where, true));
      continue;
    }
    if (!SCALARS.has(field.type)) errors.push(`${where}: tipo desconhecido "${String(field.type)}"`);
    const extra = isNumeric(field) ? numberNameError(field.label, field.type === "duration") : null;
    if (extra) errors.push(`${where}: ${extra}`);
    if (field.type === "choice" && !(field.options && field.options.length > 0 && field.options.length <= CUSTOM_LIMITS.options)) {
      errors.push(`${where}: choice precisa de 1 a ${CUSTOM_LIMITS.options} opções`);
    }
  }
  if (fields.length > CUSTOM_LIMITS.fields) errors.push(`${path}: no máximo ${CUSTOM_LIMITS.fields} campos`);
  return errors;
}

/** O campo de onde sai o valor, ou o motivo de ele nao servir. */
function valueError(fields: readonly CustomField[], value: LayoutValue, numeric: boolean): string | null {
  if (typeof value === "string") {
    const field = fieldOf(fields, value);
    if (!field) return `o campo "${value}" não existe`;
    if (isList(field)) return `"${value}" é uma lista: use uma conta (count, sum, avg, max, min)`;
    return numeric && !isNumeric(field) ? `"${value}" não é um número` : null;
  }
  const list = fieldOf(fields, value.list);
  if (!isList(list)) return `a lista "${value.list}" não existe`;
  if (!words(value.label, CUSTOM_LIMITS.label)) return `a conta sobre "${value.list}" precisa de um nome`;
  const counted = value.op === "count" ? undefined : fieldOf(list.fields, value.of);
  const extra = numberNameError(value.label, counted?.type === "duration");
  if (extra) return `a conta sobre "${value.list}": ${extra}`;
  if (value.op === "count") return null;
  return isNumeric(fieldOf(list.fields, value.of)) ? null : `"${value.list}.${value.of}" não é um número`;
}

function blockErrors(fields: readonly CustomField[], block: LayoutBlock): string[] {
  const many = (values: LayoutValue[], numeric: boolean) => [
    ...(values.length === 0 || values.length > CUSTOM_LIMITS.items ? [`precisa de 1 a ${CUSTOM_LIMITS.items} valores`] : []),
    ...values.map((value) => valueError(fields, value, numeric)),
  ];
  const within = (key: string, check: (list: CustomListField) => (string | null)[]) => {
    const list = fieldOf(fields, key);
    return isList(list) ? check(list) : [`a lista "${key}" não existe`];
  };
  const has = (list: CustomListField, key: string, numeric = false) => {
    const field = fieldOf(list.fields, key);
    if (!field) return `"${list.key}.${key}" não existe`;
    return numeric && !isNumeric(field) ? `"${list.key}.${key}" não é um número` : null;
  };
  const found = ((): (string | null)[] => {
    switch (block.type) {
      case "figures":
        return [valueError(fields, block.main, false), block.side === undefined ? null : valueError(fields, block.side, false)];
      case "stats":
        return [...many(block.items, false), block.items.length > 4 ? "a faixa leva no máximo 4 números" : null];
      case "facts":
        return many(block.items, false);
      case "scale":
        return [...many(block.items, true), Number.isInteger(block.max) && block.max >= 2 && block.max <= 10 ? null : "max vai de 2 a 10"];
      case "bars":
      case "line":
      case "parts":
        return within(block.list, (list) => [has(list, block.label), has(list, block.value, true)]);
      case "rows":
        return within(block.list, (list) => [has(list, block.name), ...(block.notes ?? []).map((key) => has(list, key)), block.value === undefined ? null : has(list, block.value)]);
      case "table":
        return within(block.list, (list) => [
          block.columns.length >= 2 && block.columns.length <= CUSTOM_LIMITS.columns ? null : `a tabela leva de 2 a ${CUSTOM_LIMITS.columns} colunas`,
          ...block.columns.map((key) => has(list, key)),
          block.bar === undefined ? null : has(list, block.bar, true),
        ]);
      case "text":
        return [fieldOf(fields, block.field)?.type === "text" ? null : `"${block.field}" não é um campo de texto`];
      default:
        return [`bloco desconhecido "${String((block as { type?: unknown }).type)}"`];
    }
  })();
  return found.filter((error): error is string => error !== null);
}

/** O que ha de errado numa definicao de tipo, em frases que o modelo consegue corrigir. Vazio: pode gravar. */
export function customDefinitionErrors(definition: CustomArtifactDefinition): string[] {
  const { name, icon, hue, fields, layout } = definition;
  const errors: string[] = [];
  if (!words(name, CUSTOM_LIMITS.name)) errors.push(`name: de 1 a ${CUSTOM_LIMITS.name} letras`);
  if (!(CUSTOM_ARTIFACT_ICONS as readonly string[]).includes(icon)) errors.push(`icon: use um de ${CUSTOM_ARTIFACT_ICONS.join(", ")}`);
  if (!(Number.isFinite(hue) && hue >= 0 && hue < 360)) errors.push("hue: de 0 a 359");
  if (fields.length === 0) errors.push("fields: falta ao menos um campo");
  if (fields.filter(isList).length > CUSTOM_LIMITS.lists) errors.push(`fields: no máximo ${CUSTOM_LIMITS.lists} listas`);
  errors.push(...fieldErrors(fields, "fields", false));
  if (layout.length === 0 || layout.length > CUSTOM_LIMITS.blocks) errors.push(`layout: de 1 a ${CUSTOM_LIMITS.blocks} blocos`);
  layout.forEach((block, index) => {
    if (block.title !== undefined && !words(block.title, CUSTOM_LIMITS.label)) errors.push(`layout[${index}]: título de 1 a ${CUSTOM_LIMITS.label} letras`);
    errors.push(...blockErrors(fields, block).map((error) => `layout[${index}] (${block.type}): ${error}`));
  });
  return errors;
}

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

/** "1.287,40" ou "R$ 92,10", como vem de uma planilha. Sem a virgula o ponto e ambiguo, e a recusa nao adivinha. */
const WRITTEN_NUMBER = /^(?:R\$\s*)?(-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+)$/;
function notNumber(value: unknown): string {
  const written = typeof value === "string" ? WRITTEN_NUMBER.exec(value.trim())?.[1] : undefined;
  if (written === undefined) return "precisa ser um número";
  return `precisa ser um número, sem aspas: "${value}" vai como ${Number(written.replaceAll(".", "").replace(",", "."))}`;
}

function scalarError(field: CustomScalarField, value: unknown): string | null {
  switch (field.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? null : notNumber(value);
    case "duration":
      return typeof value === "number" && Number.isFinite(value) && value >= 0 ? null : "precisa ser a duração em minutos";
    case "boolean":
      return typeof value === "boolean" ? null : "precisa ser true ou false";
    case "date":
      return typeof value === "string" && validDate(value) ? null : "precisa ser uma data AAAA-MM-DD";
    case "choice":
      return typeof value === "string" && (field.options ?? []).includes(value) ? null : `precisa ser um de: ${(field.options ?? []).join(", ")}`;
    default:
      return typeof value === "string" && value.length <= CUSTOM_LIMITS.text ? null : `precisa ser um texto de até ${CUSTOM_LIMITS.text} letras`;
  }
}

const tooManyRows = (found: number) =>
  `no máximo ${CUSTOM_LIMITS.rows} linhas e vieram ${found}: grave as primeiras ${CUSTOM_LIMITS.rows} e diga à pessoa quantas ficaram de fora (${found - CUSTOM_LIMITS.rows})`;

function recordErrors(fields: readonly CustomField[], values: Record<string, unknown>, path: string): string[] {
  const errors = Object.keys(values).filter((key) => !fieldOf(fields, key)).map((key) => `${path}${key}: o tipo não tem este campo`);
  for (const field of fields) {
    const value = Object.hasOwn(values, field.key) ? values[field.key] : undefined;
    const where = `${path}${field.key}`;
    if (value === undefined) {
      if (field.required) errors.push(`${where}: falta (${field.label})`);
    } else if (field.type === "list") {
      if (!Array.isArray(value)) errors.push(`${where}: precisa ser uma lista`);
      else if (value.length > CUSTOM_LIMITS.rows) errors.push(`${where}: ${tooManyRows(value.length)}`);
      else {
        value.forEach((row: unknown, index) => {
          if (typeof row !== "object" || row === null || Array.isArray(row)) errors.push(`${where}[${index}]: precisa ser um objeto`);
          else errors.push(...recordErrors(field.fields, row as Record<string, unknown>, `${where}[${index}].`));
        });
      }
    } else {
      const error = scalarError(field, value);
      if (error) errors.push(`${where}: ${error}`);
    }
  }
  return errors;
}

/** Uma tabela inteira com o mesmo engano daria uma frase por linha: estas bastam para corrigir todas. */
const ERRORS_SHOWN = 20;

/** O que ha de errado nos valores de um registro, contra os campos do tipo. */
export function customValuesErrors(fields: readonly CustomField[], values: CustomValues): string[] {
  const errors = recordErrors(fields, values, "");
  if (errors.length > ERRORS_SHOWN) return [...errors.slice(0, ERRORS_SHOWN), `há mais erros como estes (${errors.length - ERRORS_SHOWN}): corrija todos`];
  return errors.length === 0 && Object.keys(values).length === 0 ? ["values: o registro está vazio"] : errors;
}
