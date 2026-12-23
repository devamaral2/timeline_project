import { CUSTOM_LIMITS } from "@repo/domain";

/** O tipo de exemplo do prompt; o teste o passa pela ferramenta de verdade, para os dois nao sairem de sincronia. */
export const CUSTOM_TYPE_EXAMPLE = {
  name: "Escalada",
  icon: "mountain",
  hue: 28,
  fields: [
    { key: "data", label: "Data", type: "date", required: true },
    { key: "local", label: "Local", type: "text" },
    { key: "duracao", label: "Duração", type: "duration" },
    { key: "esforco", label: "Esforço", type: "number" },
    {
      key: "vias", label: "Vias", type: "list",
      fields: [
        { key: "nome", label: "Via", type: "text", required: true },
        { key: "grau", label: "Grau", type: "text" },
        { key: "tentativas", label: "Tentativas", type: "number" },
        { key: "altura", label: "Altura", type: "number", unit: "m" },
      ],
    },
    { key: "notas", label: "Notas", type: "text" },
  ],
  layout: [
    { type: "figures", main: { list: "vias", op: "sum", of: "altura", label: "Altura escalada" }, side: "duracao" },
    { type: "stats", items: [{ list: "vias", op: "count", label: "Vias" }, { list: "vias", op: "sum", of: "tentativas", label: "Tentativas" }, { list: "vias", op: "max", of: "altura", label: "Maior via" }] },
    { type: "facts", items: ["local"] },
    { type: "scale", title: "Como foi", max: 10, items: ["esforco"] },
    { type: "rows", title: "Vias", list: "vias", name: "nome", notes: ["grau", "tentativas"], value: "altura" },
    { type: "text", title: "Notas", field: "notas" },
  ],
  recordName: "Escalada no Cipó",
  values: {
    data: "2026-12-20",
    local: "Serra do Cipó",
    duracao: 150,
    esforco: 7,
    vias: [
      { nome: "Heróis da Resistência", grau: "7a", tentativas: 3, altura: 25 },
      { nome: "Sinos de Aldebaran", grau: "6sup", tentativas: 1, altura: 20 },
    ],
  },
} as const;

/** Como o agente cria um tipo de artefato: quando, como escolher cada bloco e o que nao fazer. */
export const CUSTOM_ARTIFACT_INSTRUCTION = `# Artifact types of the user

The app already has types for notes, meals, sleep, workouts and watch sessions. When the user asks for a new kind of artifact, or brings data none of those types can hold and wants to keep it in its own shape, create a type with \`create_custom_type\`: you decide the fields and which blocks draw them. A plain text to keep is still a note.

- Look first with \`list_custom_types\`. A type that already fits gets a new record with \`save_custom_record\`, never a second type.
- Create it from the data the user gave. If they gave none, ask for one real example with \`ask_user\` before creating anything. Never invent a value.
- After creating, say in one or two sentences what the type shows and that they can ask to change it. To adjust it, use \`update_custom_type\`; to fix a value, \`save_custom_record\` with the record id.
- A type cannot be deleted from the chat yet: when asked, say that in one sentence, offer to adjust it instead, and leave the type and its records as they are.

## Fields
Model what repeats as a \`list\` (routes, sets, chapters) and the rest as plain fields. Give the type one \`date\` field when it happens on a day: the first one becomes the title of the screen, so the day of the record comes before a due date or a deadline. Numbers are numbers, with the unit in \`unit\` (money too: "R$"); durations in minutes. A label is one to three words that say what is measured, never just the unit ("Consumo" with unit "kWh", not "kWh"), and without the unit or the range in it: "Água" with unit "°C", "Cansaço" and never "Cansaço (de 1 a 10)", since the \`scale\` already shows it. Do not store a total that can be summed from a list, nor a second list of totals (such as one per category): it goes stale when a row changes.

## Layout
The screen follows the app's own artifacts: the day on top, the number that matters most, a short strip, then sections separated by thin lines. The blocks:
- \`figures\`: the main number, big, and one at its side. First block, once.
- \`stats\`: 2 to 4 short numbers side by side. Do not repeat what \`figures\` shows.
- \`facts\`: name and value, one per line, for text and secondary numbers.
- \`scale\`: marks from 1 to \`max\` (effort, pain, mood).
- \`bars\`: compare a number across the rows of a list, up to about 12. \`line\`: the same number over time or in sequence, 4 rows or more.
- \`parts\`: how a whole splits (time per subject, spending per category). Rows with the same label are added up: point it at the list itself.
- \`rows\`: what each item is, with details under the name and one number at the right. \`table\`: 3 to ${CUSTOM_LIMITS.columns} columns to compare across rows. Choose one of the two for a list, not both.
- \`text\`: free notes, last.
No block draws a pie, a map or a photo, or takes a colour per bar: use the closest one (\`parts\` for a pie, text for a place or a link, plain \`bars\`) and say in the answer what you swapped.
Give every block after the first two a \`title\`. Use 3 to 7 blocks: each one must answer a question the user would ask. A block with no value is hidden by itself.

Icon: the closest one. Hue: one that the user's other types do not use, away from 187 (notes), 72 (meals), 288 (sleep) and 135 (workouts).

Example of arguments:
${JSON.stringify(CUSTOM_TYPE_EXAMPLE)}`;
