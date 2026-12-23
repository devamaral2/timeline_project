import { type ElementNode, createParser } from "../../../packages/generative-ui/node_modules/@openuidev/lang-core";
import { answerText, type ComponentName, components, splitAnswer, USE_CASES } from "@repo/generative-ui";
import { PROMPT_EXAMPLE } from "../../../packages/generative-ui/src/examples";
import { specLibrary } from "../../../packages/generative-ui/src/prompt";
import { fieldLabel, type FieldValue, type FormField, formMessage, initialValue, isMissing } from "../../../apps/web/src/components/generative-ui/form-model";
import { formatNumber } from "../../../apps/web/src/components/generative-ui/values";
import { partsBlock, tableBlock } from "../../../apps/web/src/components/generative-ui/view-blocks";

/**
 * As telas geradas (ADR 0073): o app le o programa com um leitor proprio, e aqui o parser da OpenUI diz que arvore cada
 * programa tem. Cada componente sai como `{ name, args }`, com os argumentos na ordem do vocabulario e sem os vazios do fim.
 */
const parser = createParser(specLibrary.toJSONSchema(), specLibrary.root);
const isNode = (value: unknown): value is ElementNode => typeof value === "object" && value !== null && "typeName" in value;

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (!isNode(value)) return value ?? null;
  const args = Object.keys(components[value.typeName as ComponentName].props.shape).map((key) => normalize(value.props[key]));
  while (args.length > 0 && args[args.length - 1] === null) args.pop();
  return { name: value.typeName, args };
}

const PROGRAMS = [
  ...[PROMPT_EXAMPLE, ...USE_CASES.map((useCase) => useCase.answer)].map((answer) => splitAnswer(answer)[1].source),
  'root = Panel([a, b])\na = Text("fica")\nb = Image("https://x.test/a.png")',
  'root = Panel([a, sumiu, b])\na = Text("aspas \\"dentro\\", barra \\\\ e\\nquebra")\nb = Note("ç [colchete] (parêntese), vírgula", "warn")',
  'root = Panel([\n  Section(\n    "Em várias linhas",\n    [Text("um"), Meter("Água", 1.5, 2, "L")]\n  )\n])',
  'root = Panel([a, b])\na = Text()\nb = Text("o outro perdeu o obrigatório")',
  'b = Text("antes da raiz")\nroot = Panel([b, b])',
  'root = Panel([BarChart(["a", "b"], [-1, 2.5])])',
  "isto não é um programa",
];

const ANSWERS = [
  PROMPT_EXAMPLE,
  "Só texto.\n\nEm dois parágrafos.",
  "Antes\n```openui-lang\nroot = Panel([])\n```\nMeio\n\n```openui\nroot = Panel([])\n```\nDepois",
  "Ainda chegando\n```openui-lang\nroot = Panel([a",
  "```ts\nconst a = 1;\n```",
  "~~~\n```openui-lang\nexemplo dentro de código\n```\n~~~\nfim",
  "",
];

const field = (over: Partial<FormField>): FormField => ({ type: "text", label: "Campo", initial: "", required: false, options: [], many: false, withTime: false, unit: "", ...over });
const FIELDS: { field: FormField; value: FieldValue }[] = [
  { field: field({ label: "Destino", required: true }), value: " Recife " },
  { field: field({ label: "Destino", required: true }), value: "" },
  { field: field({ label: "Vazio" }), value: "" },
  { field: field({ type: "number", label: "Orçamento", unit: "R$" }), value: "1200,50" },
  { field: field({ type: "number", label: "Pessoas", unit: "pessoas" }), value: "3" },
  { field: field({ type: "number", label: "Peso" }), value: "abc" },
  { field: field({ type: "date", label: "Ida", required: true }), value: "2027-01-15" },
  { field: field({ type: "date", label: "Início", withTime: true }), value: "2027-01-15T09:30" },
  { field: field({ type: "date", label: "Início", withTime: true }), value: "2027-01-15T" },
  { field: field({ type: "date", label: "Início", withTime: true }), value: "T" },
  { field: field({ type: "choice", label: "Motivo", options: ["Lazer", "Trabalho"] }), value: "Lazer" },
  { field: field({ type: "choice", label: "Preparar", options: ["Mala", "Hotel"], many: true }), value: ["Mala", "Hotel"] },
  { field: field({ type: "choice", label: "Preparar", options: ["Mala", "Hotel"], many: true }), value: [] },
];
const asList = (value: FieldValue): string[] => (Array.isArray(value) ? value : [value]);

/** O que o web desenha com um Breakdown do maior tamanho e com uma Table: o app tem de dar as mesmas cores, na ordem. */
const CHAT_BLOCKS = {
  breakdown: partsBlock({ slices: ["Sono", "Treino", "Estudo", "Leitura", "Casa", "Outros"].map((label, index) => ({ props: { label, value: 6 - index } })) as never, unit: "h" }),
  table: tableBlock({ columns: ["Dia", "Horas"], rows: [["Seg", 1]] }),
};

const NUMBERS = [0, 7.2, 1234.5, 0.005, 1.005, -3.456, 1000000, 2.5];

export function generativeUiFixtures(): Record<string, unknown> {
  return {
    "generative-ui": {
      vocabulary: Object.fromEntries(
        Object.entries(components).map(([name, component]) => [name, Object.values(component.props.shape).filter((prop) => !prop.safeParse(undefined).success).length]),
      ),
      programs: PROGRAMS.map((program) => ({ program, root: normalize(parser.parse(program).root) })),
      answers: ANSWERS.map((answer) => ({ answer, parts: splitAnswer(answer).map(({ kind, source }) => ({ kind, source })), text: answerText(answer) })),
      fields: FIELDS.map(({ field: item, value }) => ({ field: item, value: asList(value), label: fieldLabel(item), missing: isMissing(item, value) })),
      initials: [
        field({ initial: "oi" }),
        field({ type: "choice", options: ["a", "b"], initial: "b" }),
        field({ type: "choice", options: ["a", "b"], initial: "c", many: true }),
      ].map((item) => ({ field: item, value: asList(initialValue(item)).filter((entry) => item.type !== "choice" || entry !== "") })),
      messages: [{ intent: "Crie uma viagem: ", answers: FIELDS }, { intent: "Siga.", answers: [] }].map(({ intent, answers }) => ({
        intent,
        answers: answers.map(({ field: item, value }) => ({ field: item, value: asList(value) })),
        message: formMessage(intent, answers),
      })),
      numbers: NUMBERS.map((value) => ({ value, plain: formatNumber(value), withUnit: formatNumber(value, "kg") })),
      chatBlocks: CHAT_BLOCKS,
    },
  };
}
