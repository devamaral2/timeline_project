import { type DefinedComponent, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";

/**
 * O vocabulario de telas do agente: o que cada componente recebe e para que serve. E a fonte unica: o worker tira daqui
 * o prompt, o web liga cada nome a um desenho (`components/generative-ui`) e o Android le os mesmos nomes. A ordem das
 * chaves e a ordem dos argumentos na linguagem, entao mudar uma chave de lugar muda a linguagem.
 *
 * O que fica de fora, de proposito: imagem de endereco remoto (o chat nunca busca uma sem a pessoa pedir) e qualquer
 * acao que grave (um botao so manda uma mensagem; quem escreve na agenda continua sendo o agente).
 */
const describe = <T extends z.ZodObject>(name: string, description: string, props: T): DefinedComponent<T, null> =>
  defineComponent({ name, description, props, component: null });

const tone = z.enum(["neutral", "good", "warn", "bad"]);

export const Text = describe("Text", "Um parágrafo de texto puro (sem markdown).", z.object({ text: z.string() }));

export const Note = describe("Note", "Um aviso curto em destaque.", z.object({ text: z.string(), tone: tone.optional() }));

export const Stat = describe(
  "Stat",
  "Um número com o rótulo; `hint` compara ou explica em poucas palavras.",
  z.object({ label: z.string(), value: z.union([z.string(), z.number()]), hint: z.string().optional(), tone: tone.optional() }),
);

export const Stats = describe("Stats", "De 2 a 4 números lado a lado.", z.object({ items: z.array(Stat.ref) }));

const series = { labels: z.array(z.string()), values: z.array(z.number()), unit: z.string().optional(), goal: z.number().optional() };

export const BarChart = describe("BarChart", "Barras para comparar até 12 valores; `goal` traça a meta.", z.object(series));

export const LineChart = describe("LineChart", "Linha para uma tendência no tempo; `goal` traça a meta.", z.object(series));

export const Slice = describe("Slice", "Uma parte de Breakdown.", z.object({ label: z.string(), value: z.number() }));

export const Breakdown = describe(
  "Breakdown",
  "De 2 a 6 partes de um total, com a porcentagem de cada uma.",
  z.object({ slices: z.array(Slice.ref), unit: z.string().optional() }),
);

export const Meter = describe(
  "Meter",
  "Quanto já foi de um total (água do dia, meta da semana).",
  z.object({ label: z.string(), value: z.number(), max: z.number(), unit: z.string().optional() }),
);

export const ScheduleItem = describe(
  "ScheduleItem",
  'Um horário de Schedule; `time` como "09:00".',
  z.object({
    time: z.string(),
    title: z.string(),
    kind: z.enum(["common", "routine", "meal", "training", "sleep"]).optional(),
    detail: z.string().optional(),
  }),
);

export const Schedule = describe("Schedule", "Os horários de um dia, em ordem.", z.object({ items: z.array(ScheduleItem.ref) }));

export const Table = describe(
  "Table",
  "Tabela de até 4 colunas curtas.",
  z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.union([z.string(), z.number()]))) }),
);

export const Option = describe(
  "Option",
  "Um caminho de Options; `send` é a mensagem enviada quando a pessoa o escolhe.",
  z.object({ title: z.string(), detail: z.string(), points: z.array(z.string()).optional(), send: z.string().optional() }),
);

export const Options = describe("Options", "De 2 a 4 caminhos comparados, cada um com o botão de escolher.", z.object({ options: z.array(Option.ref) }));

export const Button = describe(
  "Button",
  "Envia `send` como a próxima mensagem da pessoa (sem ele, o rótulo).",
  z.object({ label: z.string(), send: z.string().optional(), variant: z.enum(["primary", "secondary"]).optional() }),
);

export const Buttons = describe("Buttons", "Até 4 ações, a principal primeiro.", z.object({ buttons: z.array(Button.ref) }));

export const Link = describe("Link", "Um endereço http(s) que abre em outra aba.", z.object({ label: z.string(), url: z.string() }));

export const TextField = describe(
  "TextField",
  "Campo de texto.",
  z.object({ label: z.string(), initial: z.string().optional(), required: z.boolean().optional() }),
);

export const NumberField = describe(
  "NumberField",
  "Campo de número.",
  z.object({ label: z.string(), initial: z.number().optional(), unit: z.string().optional(), required: z.boolean().optional() }),
);

export const ChoiceField = describe(
  "ChoiceField",
  "Escolha entre opções; `many` deixa marcar várias.",
  z.object({ label: z.string(), options: z.array(z.string()), initial: z.string().optional(), many: z.boolean().optional() }),
);

export const DateField = describe(
  "DateField",
  'Dia, ou dia e hora com `withTime`; `initial` como "2026-12-24" ou "2026-12-24T09:00".',
  z.object({ label: z.string(), initial: z.string().optional(), withTime: z.boolean().optional(), required: z.boolean().optional() }),
);

export const Form = describe(
  "Form",
  "Campos preenchidos de uma vez. `intent` abre a mensagem enviada, seguida de cada campo e o valor. O app já marca os opcionais.",
  z.object({
    intent: z.string(),
    fields: z.array(z.union([TextField.ref, NumberField.ref, ChoiceField.ref, DateField.ref])),
    submit: z.string().optional(),
  }),
);

const blocks = [
  Text.ref,
  Note.ref,
  Stats.ref,
  BarChart.ref,
  LineChart.ref,
  Breakdown.ref,
  Meter.ref,
  Schedule.ref,
  Table.ref,
  Options.ref,
  Buttons.ref,
  Link.ref,
  Form.ref,
] as const;

export const Section = describe("Section", "Um grupo com título curto.", z.object({ title: z.string(), children: z.array(z.union(blocks)) }));

export const Panel = describe(
  "Panel",
  "A tela inteira: os blocos de cima para baixo.",
  z.object({ children: z.array(z.union([...blocks, Section.ref])) }),
);

/** O componente que abre todo programa: `root = Panel([...])`. */
export const ROOT_COMPONENT = "Panel";

export const components = {
  Panel,
  Section,
  Text,
  Note,
  Stats,
  Stat,
  BarChart,
  LineChart,
  Breakdown,
  Slice,
  Meter,
  Schedule,
  ScheduleItem,
  Table,
  Options,
  Option,
  Buttons,
  Button,
  Link,
  Form,
  TextField,
  NumberField,
  ChoiceField,
  DateField,
} as const;

export type ComponentName = keyof typeof components;
export type PropsOf<N extends ComponentName> = z.infer<(typeof components)[N]["props"]>;
