/**
 * Fixtures da tela do artefato (ADR 0074): leituras com o `view` que o servidor monta (`artifactViewOf` e
 * `customArtifactView`), que juntas cobrem os tipos com tela e todos os blocos, e uma tela escrita à mão com o que um
 * app já instalado pode receber de um servidor mais novo.
 *
 * Todos os valores são inventados: o repositório é público.
 */
import { customArtifactView, withArtifactView } from "@repo/generative-ui/view";
import type { ArtifactView, CustomArtifactDefinition, CustomValues, ViewBlock } from "@repo/contracts";
import { artifactViewSchema } from "../../../packages/contracts/src/artifact-view-schema";
import { customArtifactDefinitionSchema, customDataSchema } from "../../../packages/contracts/src/custom-artifact-schema";
import { artifactSchema } from "../../../packages/contracts/src/schemas";
import { artifact, documentOf, food, pendingData, SLEEP_COMPARED } from "./documents";
import { SESSIONS } from "./workout-session";

/** A lista dos blocos do contrato; o `Record` acusa o bloco novo que ficar de fora. */
const BLOCK_TYPES: Record<ViewBlock["type"], true> = {
  title: true, figures: true, progress: true, stats: true, parts: true, facts: true, rows: true, pairs: true, steps: true, table: true,
  ranges: true, scale: true, route: true, bars: true, line: true, text: true, status: true, section: true, group: true,
};

/** Um tipo da pessoa com todos os tipos de campo e de bloco que o layout aceita. */
const DEFINITION: CustomArtifactDefinition = customArtifactDefinitionSchema.parse({
  name: "Escalada",
  icon: "mountain",
  hue: 312,
  fields: [
    { key: "dia", label: "Dia", type: "date" },
    { key: "duracao", label: "Duração", type: "duration" },
    { key: "vias_feitas", label: "Vias feitas", type: "number" },
    { key: "local", label: "Local", type: "choice", options: ["Muro", "Rocha"] },
    { key: "encadenou", label: "Encadenou", type: "boolean" },
    { key: "esforco", label: "Esforço", type: "number" },
    { key: "anotacao", label: "Anotação", type: "text" },
    {
      key: "vias",
      label: "Vias",
      type: "list",
      fields: [
        { key: "nome", label: "Nome", type: "text" },
        { key: "estilo", label: "Estilo", type: "choice", options: ["Guiada", "Top rope"] },
        { key: "metros", label: "Altura", type: "number", unit: "m" },
        { key: "tempo", label: "Tempo", type: "duration" },
      ],
    },
  ],
  layout: [
    { type: "figures", main: { list: "vias", op: "sum", of: "metros", label: "Metros escalados" }, side: "duracao" },
    { type: "stats", items: ["vias_feitas", "local", "encadenou"] },
    { type: "facts", title: "Sobre o dia", items: ["local", "encadenou"] },
    { type: "scale", title: "Como foi", max: 5, items: ["esforco"] },
    { type: "bars", title: "Altura por via", list: "vias", label: "nome", value: "metros", goal: 20 },
    { type: "line", title: "Tempo por via", list: "vias", label: "nome", value: "tempo" },
    { type: "parts", title: "Estilos", list: "vias", label: "estilo", value: "metros" },
    { type: "rows", title: "Vias", list: "vias", name: "nome", notes: ["estilo", "tempo"], value: "metros" },
    { type: "table", title: "Tabela", list: "vias", columns: ["nome", "metros", "tempo"], bar: "metros" },
    { type: "text", title: "Anotação", field: "anotacao" },
  ],
});

const VALUES: CustomValues = {
  dia: "2027-03-02",
  duracao: 135,
  vias_feitas: 3,
  local: "Muro",
  encadenou: true,
  esforco: 4,
  anotacao: "A terceira via pediu duas quedas antes de sair.",
  vias: [
    { nome: "Aresta", estilo: "Guiada", metros: 18, tempo: 12 },
    { nome: "Diedro", estilo: "Top rope", metros: 12, tempo: 9 },
    { nome: "Teto", estilo: "Guiada", metros: 24.5, tempo: 21 },
  ],
};

const CUSTOM = artifactSchema.parse({
  ...artifact({ id: "doc-custom", name: "Escalada de terça", type: "text", tags: ["esporte"], data: { body: "" } }),
  type: "custom",
  customType: { id: "type-climb", name: DEFINITION.name, icon: DEFINITION.icon, hue: DEFINITION.hue },
  data: customDataSchema.parse({ typeId: "type-climb", values: VALUES }),
});

/** O que nenhum tipo de hoje monta, mas o contrato aceita. */
const EXTRA: ArtifactView = artifactViewSchema.parse({
  version: 1,
  spacing: "regular",
  blocks: [
    { type: "progress", label: "Meta da semana", value: "3 de 4 treinos", percent: 75, color: "routine" },
    { type: "stats", items: [{ value: "82", label: "Nota", hint: "+4", tone: "good" }, { value: "61", label: "FC", hint: "igual", tone: "warn" }, { value: "2", label: "Faltas", hint: "-1", tone: "bad" }] },
    { type: "table", columns: [{ label: "Item" }, { label: "Valor" }], rows: [{ cells: ["Um item com um nome comprido que quebra a linha", null] }, { cells: ["Outro"] }] },
  ],
});

/** Um servidor mais novo: blocos, cores e tons que este app não conhece. Fica fora do esquema de hoje de propósito. */
const NEWER = {
  version: 1,
  hue: 40,
  spacing: "wide",
  blocks: [
    { type: "map", say: "Mapa da largada à chegada", pins: [[0, 0]] },
    { type: "hologram", frames: 3 },
    { type: "progress", percent: 50, color: "neon" },
    { type: "parts", layout: "grid", bar: "wavy", items: [{ label: "Um", weight: 1, color: "neon", amount: [{ value: "1" }] }] },
    { type: "stats", items: [{ value: "1", label: "Um", tone: "great" }] },
    { type: "status", tone: "warning", text: "Aviso de um tom novo" },
    { type: "section", style: "boxed", title: "Seção de um estilo novo", children: [{ type: "text", style: "huge", text: "Texto de um estilo novo" }] },
  ],
};

export function artifactViewFixtures(): Record<string, unknown> {
  const custom = { ...CUSTOM, view: customArtifactView(DEFINITION, VALUES) };
  const artifacts = [
    documentOf("food"),
    food("doc-food-pending", "Prato novo", {}, pendingData),
    food("doc-food-failed", "Prato que falhou", {}, { ...pendingData, generation: { status: "failed" } }),
    food("doc-food-bare", "Sem macros", {}, { totals: { totalCaloriesKcal: 40, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 }, recipe: undefined }),
    documentOf("training"),
    SLEEP_COMPARED,
    ...["doc-walk", "doc-treadmill", "doc-free"].map((id) => SESSIONS.find((item) => item.id === id)),
    custom,
  ].map((item) => artifactSchema.parse(withArtifactView(item as never)));

  const drawn = new Set<string>();
  const walk = (blocks: readonly ViewBlock[]) => {
    for (const block of blocks) {
      drawn.add(block.type);
      if (block.type === "section" || block.type === "group") walk(block.children);
    }
  };
  for (const item of artifacts) walk(item.view?.blocks ?? []);
  walk(EXTRA.blocks);
  const missing = Object.keys(BLOCK_TYPES).filter((type) => !drawn.has(type));
  if (missing.length > 0) throw new Error(`a fixture artifact-view não desenha: ${missing.join(", ")}`);

  return {
    "artifact-view": { blockTypes: Object.keys(BLOCK_TYPES), artifacts, extra: EXTRA, newer: NEWER },
    "documents-detail-custom": artifactSchema.parse(custom),
  };
}
