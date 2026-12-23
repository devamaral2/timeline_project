/**
 * Os tipos de artefato criados pela pessoa (ADR 0074): os campos que um registro guarda e o layout, em JSON, que aponta
 * para eles. O layout nunca traz um valor: quem junta os dois e o servidor, e o resultado e um `ArtifactView`.
 */

export type CustomFieldType = "text" | "number" | "duration" | "date" | "choice" | "boolean";

interface FieldBase {
  /** `snake_case`, estavel: e a chave do valor no registro. */
  key: string;
  /** O nome que a tela mostra. */
  label: string;
  required?: boolean;
}

export interface CustomScalarField extends FieldBase {
  /** `duration` guarda minutos. */
  type: CustomFieldType;
  /** A unidade de um `number` ("kg", "km"). */
  unit?: string;
  /** Os valores de um `choice`. */
  options?: string[];
}

/** Uma lista de linhas iguais (as vias da sessao, os exercicios, os trechos). Uma lista nao guarda outra. */
export interface CustomListField extends FieldBase {
  type: "list";
  fields: CustomScalarField[];
}

export type CustomField = CustomScalarField | CustomListField;

/** Um numero ou texto do registro: o campo, ou uma conta sobre uma lista. */
export type LayoutValue =
  | string
  | { list: string; op: "count"; label: string }
  | { list: string; op: "sum" | "avg" | "max" | "min"; of: string; label: string };

/** `title`, em qualquer bloco, poe o nome da secao em cima dele. */
interface LayoutBase {
  title?: string;
}

export type LayoutBlock =
  | (LayoutBase & { type: "figures"; main: LayoutValue; side?: LayoutValue })
  | (LayoutBase & { type: "stats"; items: LayoutValue[] })
  | (LayoutBase & { type: "facts"; items: LayoutValue[] })
  | (LayoutBase & { type: "scale"; max: number; items: LayoutValue[] })
  | (LayoutBase & { type: "bars" | "line"; list: string; label: string; value: string; goal?: number })
  | (LayoutBase & { type: "parts"; list: string; label: string; value: string })
  | (LayoutBase & { type: "rows"; list: string; name: string; notes?: string[]; value?: string })
  | (LayoutBase & { type: "table"; list: string; columns: string[]; bar?: string })
  | (LayoutBase & { type: "text"; field: string });

/** Os desenhos que um tipo da pessoa pode ter na capsula: a lista unica, que o esquema e o dominio leem. */
export const CUSTOM_ARTIFACT_ICONS = [
  "activity", "book", "calendar", "camera", "car", "chart", "coffee", "dumbbell", "flag",
  "heart", "home", "leaf", "map", "mountain", "music", "paw", "star", "wallet",
] as const;

export type CustomArtifactIcon = (typeof CUSTOM_ARTIFACT_ICONS)[number];

/** O que a lista e a capsula mostram do tipo de um artefato `custom`. */
export interface CustomArtifactTypeRef {
  id: string;
  name: string;
  icon: CustomArtifactIcon;
  hue: number;
}

export interface CustomArtifactDefinition {
  name: string;
  icon: CustomArtifactIcon;
  hue: number;
  fields: CustomField[];
  layout: LayoutBlock[];
}

export type CustomScalar = string | number | boolean;
export type CustomValues = Record<string, CustomScalar | Record<string, CustomScalar>[]>;

/** O `data` de um artefato `custom`. */
export interface CustomArtifactData {
  /** O tipo da pessoa (`artifact_types`) que diz os campos e o layout. */
  typeId: string;
  values: CustomValues;
}
