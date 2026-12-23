import { listOf, numberOf, textOf } from "./values";

/** As regras do formulario gerado, sem React: ler os campos do programa e montar a mensagem. */

export type FieldValue = string | string[];

export interface FormField {
  type: "text" | "number" | "choice" | "date";
  label: string;
  initial: string;
  required: boolean;
  options: string[];
  many: boolean;
  withTime: boolean;
  unit: string;
}

const TYPES: Record<string, FormField["type"]> = { TextField: "text", NumberField: "number", ChoiceField: "choice", DateField: "date" };

/** Os campos de `Form`, na ordem; um filho que nao e campo cai fora. */
export function fieldsOf(value: unknown): FormField[] {
  return listOf(value).flatMap((child) => {
    const { typeName, props } = (child ?? {}) as { typeName?: string; props?: Record<string, unknown> };
    const type = typeName ? TYPES[typeName] : undefined;
    if (!type || !props) return [];
    return [{
      type,
      label: textOf(props.label),
      initial: textOf(props.initial),
      required: props.required === true,
      options: [...new Set(listOf(props.options).map(textOf).filter(Boolean))],
      many: props.many === true,
      withTime: props.withTime === true,
      unit: textOf(props.unit),
    }];
  });
}

/** O rotulo na tela: o app marca o opcional e diz a unidade, a menos que o rotulo ja a diga. */
export function fieldLabel(field: FormField): string {
  const label = `${field.label}${field.required ? "" : " (opcional)"}`;
  return !field.unit || field.label.toLowerCase().includes(field.unit.toLowerCase()) ? label : `${label}, em ${field.unit}`;
}

export function initialValue(field: FormField): FieldValue {
  if (field.type !== "choice") return field.initial;
  const known = field.options.includes(field.initial) ? field.initial : "";
  return field.many ? [known].filter(Boolean) : known;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** O valor como a pessoa o escreveria: a data em dd/mm/aaaa, as escolhas separadas por virgula. Vazio quando falta. */
export function readableValue(field: FormField, value: FieldValue): string {
  if (Array.isArray(value)) return value.join(", ");
  const text = value.trim();
  if (field.type === "number") {
    const number = numberOf(text.replace(",", "."));
    return number === null ? "" : `${String(number).replace(".", ",")}${field.unit ? ` ${field.unit}` : ""}`;
  }
  if (field.type !== "date") return text;
  const [day = "", time = ""] = text.split("T");
  const match = DAY.exec(day);
  if (!match || (field.withTime && !time)) return "";
  const readable = `${match[3]}/${match[2]}/${match[1]}`;
  return field.withTime ? `${readable} às ${time.slice(0, 5)}` : readable;
}

/** Falta: o obrigatorio vazio, e o que foi escrito mas nao se le (um numero com letras, um dia sem a hora). */
export function isMissing(field: FormField, value: FieldValue): boolean {
  if (readableValue(field, value)) return false;
  const touched = typeof value === "string" && value.replace("T", "").trim() !== "";
  return field.required || touched;
}

/** A mensagem que o formulario envia: a intencao e uma linha por campo preenchido. */
export function formMessage(intent: string, answers: { field: FormField; value: FieldValue }[]): string {
  const lines = answers.flatMap(({ field, value }) => {
    const readable = readableValue(field, value);
    return readable ? [`- ${field.label}: ${readable}`] : [];
  });
  return [`${intent.replace(/[\s:.]+$/, "")}${lines.length > 0 ? ":" : "."}`, ...lines].join("\n");
}
