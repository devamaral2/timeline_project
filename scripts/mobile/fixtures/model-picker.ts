/**
 * Fixtures do seletor de modelo (spec #509): as regras puras, os textos, os favoritos e o mapa de logos do web, com entradas
 * e saídas que o Kotlin reproduz. As opções têm um modelo em várias conexões, um que só liga e desliga o pensamento, um de
 * um nível só, um sem nível e os apelidos, que as opções das outras fixtures (uma conexão por modelo) não cobrem.
 */
import "../css-stub";
import type { ModelSelection } from "../../../packages/contracts/src/agent/model.dto";
import { modelOptionsSchema, personAgentsSchema } from "../../../packages/contracts/src/schemas";
import { MODEL_WAITING_TEXTS } from "../../../apps/web/src/components/hub/model-picker";
import { companyMark, providerMark } from "../../../apps/web/src/components/marks/brand-mark";
import { EFFORT_LABELS } from "../../../apps/web/src/lib/agent-chat/model-selection";
import { readFavoriteIds, toggleFavoriteId } from "../../../apps/web/src/lib/model-picker/favorites";
import {
  allowedCompanies, chooseConnection, chooseEntry, chooseLevel, chooseSwitch, chooseThinking, effortControl,
  findChoice, levelText, isChosen, modelBlocks, openingBlock, pickerSubtitle, pickerSwitches, pickerTitle, searchModels, sentSelection, storedView,
  EMPTY_MEMORY, type Picked, type PickerMemory, type PickerTarget, type PickerTargetKind,
} from "../../../apps/web/src/lib/model-picker/rules";
import { PICKER_TEXTS } from "../../../apps/web/src/lib/model-picker/texts";
import { agentPickerKind } from "../../../apps/web/src/lib/person-agents/form";
import { marksSourceHash } from "../marks-source";

type Effort = ModelSelection["effort"];

const connection = (
  provider: string,
  name: string,
  model: string,
  efforts: Effort[],
  extra: { fast?: boolean; ultracode?: boolean; noDataCollection?: true } = {},
) => ({ provider, name, model, efforts, fast: false, ultracode: false, ...extra });

const claude = (model: string, efforts: Effort[], extra?: { fast?: boolean; ultracode?: boolean }) =>
  connection("claude_code", "Claude (local)", model, efforts, extra);
const anthropic = (model: string, efforts: Effort[], extra?: { fast?: boolean }) =>
  connection("anthropic", "Anthropic", model, efforts, extra);
const openai = (model: string, efforts: Effort[]) => connection("openai", "OpenAI", model, efforts);
const router = (model: string, efforts: Effort[]) => connection("openrouter", "OpenRouter", model, efforts, { noDataCollection: true });

const COMPANIES = [
  {
    id: "anthropic",
    name: "Anthropic",
    models: [
      {
        id: "anthropic/claude-opus-5.6",
        name: "Claude Opus 5.6",
        connections: [
          claude("opus", ["low", "medium", "high", "xhigh", "max"], { fast: true, ultracode: true }),
          anthropic("claude-opus-5-6", ["low", "medium", "high"], { fast: true }),
          router("anthropic/claude-opus-5.6", ["low", "high"]),
        ],
      },
      {
        id: "anthropic/claude-sonnet-5.6",
        name: "Claude Sonnet 5.6",
        connections: [claude("sonnet", ["low", "medium", "high"], { ultracode: true }), anthropic("claude-sonnet-5-6", ["low", "medium", "high", "max"])],
      },
      { id: "anthropic/claude-haiku-5.5", name: "Claude Haiku 5.5", connections: [anthropic("claude-haiku-5-5", ["none", "high"])] },
      { id: "~anthropic/claude-latest", name: "Claude (mais novo)", connections: [router("~anthropic/claude-latest", ["low", "medium"])] },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    models: [
      {
        id: "openai/gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        connections: [openai("gpt-6.2-sol", ["none", "minimal", "low", "medium", "high", "xhigh", "max"]), router("openai/gpt-6.2-sol", ["low", "medium"])],
      },
      { id: "openai/gpt-6.2-mini", name: "GPT-6.2 mini", connections: [openai("gpt-6.2-mini", ["medium"])] },
      { id: "openai/o-lite", name: "o-lite", connections: [openai("o-lite", ["none"])] },
      { id: "openai/gpt-image", name: "GPT Image", connections: [openai("gpt-image", [])] },
      { id: "openai/gpt-latest", name: "GPT Latest", connections: [openai("gpt-latest", ["low"])] },
    ],
  },
  {
    id: "google",
    name: "Google",
    models: [
      {
        id: "google/gemini-4-neon",
        name: "Gemini 4 Neon",
        connections: [router("google/gemini-4-neon", ["none", "low"]), connection("free", "Grátis", "google/gemini-4-neon", ["none", "low"])],
      },
    ],
  },
  { id: "baidu", name: "Baidu", models: [{ id: "baidu/ernie-5.5", name: "ERNIÊ 5.5", connections: [router("baidu/ernie-5.5", [])] }] },
  {
    id: "deepseek",
    name: "DeepSeek",
    models: [{ id: "deepseek/deepseek-flash", name: "DeepSeek Flash", connections: [connection("free", "Grátis", "~deepseek/deepseek-flash-latest", ["low", "medium", "high"])] }],
  },
];

/** O modelo num computador da pessoa (ADR 0107): um provedor como os outros, com o nome do computador na conexão. */
const COMPUTER = "machine-00000000-0000-4000-8000-000000000001";
const WITH_COMPUTER = {
  id: "prism-ml",
  name: "PrismML",
  models: [{ id: "prism-ml/bonsai-2-9b", name: "Bonsai 2 9B", connections: [connection(COMPUTER, "mesa-linux", "bonsai-2-9b", ["none", "medium"])] }],
};

const PRIVATE = ["anthropic", "openrouter"];

/** Uma empresa grande, para o corte da busca. */
const MANY = [
  {
    id: "meta",
    name: "Meta",
    models: Array.from({ length: 70 }, (_, index) => ({ id: `meta/llama-${index}`, name: `Llama ${index}`, connections: [router(`meta/llama-${index}`, [])] })),
  },
];

const select = (provider: string, model: string, effort: Effort, extra: Pick<ModelSelection, "fast" | "ultracode" | "noDataCollection"> = {}): ModelSelection => ({
  provider,
  model,
  effort,
  ...extra,
});

/** As opções do seletor, que as fixtures dos agentes também usam. */
export const PICKER_OPTIONS = modelOptionsSchema.parse({
  companies: [...COMPANIES, WITH_COMPUTER],
  default: select("anthropic", "claude-sonnet-5-6", "medium"),
});

const memory = (part: Partial<PickerMemory> = {}): PickerMemory => ({ ...EMPTY_MEMORY, ...part });

const MEMORIES: PickerMemory[] = [
  memory(),
  memory({ effort: "max", provider: "claude_code" }),
  memory({ effort: "minimal", provider: "openrouter", ultracode: { claude_code: true }, fast: { "claude_code|opus": true, "anthropic|claude-opus-5-6": true }, noDataCollection: { openrouter: true } }),
  memory({ thinkOff: { "anthropic/claude-haiku-5.5": true, "google/gemini-4-neon": false } }),
  memory({ effort: "high", thinkOff: { "anthropic/claude-haiku-5.5": false, "google/gemini-4-neon": true } }),
];

const ASKED: (ModelSelection | null)[] = [
  null,
  select("claude_code", "opus", "xhigh", { fast: true, ultracode: true }),
  select("claude_code", "sonnet", "max", { fast: true }),
  select("anthropic", "claude-opus-5-6", "max", { ultracode: true }),
  select("openrouter", "anthropic/claude-opus-5.6", "medium"),
  select("anthropic", "claude-haiku-5-5", "none"),
  select("anthropic", "claude-haiku-5-5", "low"),
  select("openai", "gpt-6.2-mini", "max"),
  select("openai", "o-lite", "high"),
  select("openai", "gpt-image", "high"),
  select("openrouter", "google/gemini-4-neon", "none"),
  select("openrouter", "sumiu/modelo", "max", { fast: true }),
  select("openrouter", "openai/gpt-6.2-sol", "low", { noDataCollection: true }),
  // A exigência num modelo que saiu da lista, e numa conexão que não a tem.
  select("openrouter", "sumiu/outro", "low", { noDataCollection: true }),
  select("anthropic", "claude-sonnet-5-6", "low", { noDataCollection: true }),
  select(COMPUTER, "bonsai-2-9b", "medium"),
  // Um computador que desligou.
  select("machine-00000000-0000-4000-8000-000000000009", "bonsai-2-9b", "none"),
];

const KINDS: PickerTargetKind[] = ["conversation", "default", "router", "checker", "helper", "agent"];

/** O que vai para o JSON de uma escolha: sem as chaves desligadas, que o Kotlin guarda como `false`. */
function selectionOf(selection: ModelSelection): ModelSelection {
  const { fast, ultracode, noDataCollection, ...rest } = selection;
  return { ...rest, ...(fast ? { fast } : {}), ...(ultracode ? { ultracode } : {}), ...(noDataCollection ? { noDataCollection } : {}) };
}

const pickedOf = (picked: Picked | undefined) => (picked ? { asked: selectionOf(picked.asked), memory: picked.memory } : null);

const companiesOf = (companies: ReturnType<typeof allowedCompanies>) =>
  companies.map((company) => ({
    id: company.id,
    models: company.models.map((model) => ({ id: model.id, providers: model.connections.map((item) => item.provider) })),
  }));

const MODELS = PICKER_OPTIONS.companies.flatMap((company) => company.models);

const TARGETS: PickerTarget[] = [
  { kind: "conversation", name: "Conversa", icon: "conversation" },
  { kind: "default", name: "Padrão", icon: "bot" },
  { kind: "router", name: "Roteador", icon: "router" },
  { kind: "agent", name: "", icon: "bot" },
  { kind: "agent", name: "Programador", icon: "code", origin: "programmer" },
  { kind: "agent", name: "Ada", icon: "code", origin: "programmer" },
  { kind: "agent", name: "Nutricionista", icon: "apple", origin: null },
  { kind: "checker", name: "Verificador", icon: "shield", origin: "checker" },
  { kind: "helper", name: "Subagente", icon: "bot", origin: "helper" },
];

const FAVORITES: string[][] = [
  [],
  ["anthropic/claude-sonnet-5.6", "google/gemini-4-neon"],
  ["openai/gpt-latest", "sumiu/modelo", "~anthropic/claude-latest", "anthropic/claude-opus-5.6"],
];

const QUERIES = ["", "  ", "claude", "CLAUDE  opus", "opus", "5", "gpt", "latest", "ernie", "Erniê", "google neon", "de fla", "sonnet-5", "zzz"];

/** Os textos que o aparelho pode ter guardado em `braid.model-favorites`, do bom ao quebrado. */
const STORED_TEXTS: (string | null)[] = [
  null,
  "",
  "{",
  "[]",
  "{}",
  "null",
  '"texto"',
  "42",
  '["anthropic/claude-sonnet-5.6","google/gemini-4-neon"]',
  '["a","a","b"]',
  '["",1,null,true,[],{"provider":"openai","model":"gpt-6.2-sol"},"c"]',
];

function readStored(raw: string | null): string[] {
  const holder = globalThis as unknown as { window?: unknown };
  const had = "window" in holder;
  const before = holder.window;
  holder.window = { localStorage: { getItem: () => raw } };
  try {
    return readFavoriteIds();
  } finally {
    if (had) holder.window = before;
    else delete holder.window;
  }
}

function texts(): Record<string, unknown> {
  const samples: Record<string, readonly (readonly unknown[])[]> = {
    switchAgent: [["Conversa"]],
    editAgent: [["Nutrição"]],
    modelCount: [[0], [1], [2]],
    favorite: [["Claude Opus 5.6"]],
    unfavorite: [["Claude Opus 5.6"]],
    pinned: [["DeepSeek Flash"]],
    searchPlaceholder: [[1], [70]],
    follows: [[""], ["esforço alto"]],
    level: [["Médio"]],
    alwaysEffort: [["Alto"]],
  };
  return Object.fromEntries(
    Object.entries(PICKER_TEXTS).map(([key, value]) => {
      if (typeof value !== "function") return [key, value];
      const run = value as (...args: unknown[]) => string;
      return [key, samples[key]?.map((args) => ({ args, result: run(...args) }))];
    }),
  );
}

/** `GET /api/ai/agents`: a ordem da tela, um agente com modelo próprio e os demais seguindo a conversa. */
const agent = (id: string, kind: string, origin: string | null, name: string, icon: string, when: string, model: ModelSelection | null) => ({
  id,
  kind,
  origin,
  name,
  icon,
  when,
  how: "",
  access: kind === "receiver" ? "coder" : null,
  features: null,
  skills: [],
  programs: null,
  model,
});

const PERSON_AGENTS = personAgentsSchema.parse({
  router: { model: null, status: "app", providers: PRIVATE },
  agents: [
    agent("agent-programmer", "receiver", "programmer", "Programador", "code", "Para código", select("claude_code", "opus", "high")),
    agent("agent-nutri", "receiver", null, "Nutricionista", "apple", "Para refeições", null),
    agent("agent-checker", "checker", "checker", "Verificador", "shield", "Confere o que vem de fora", null),
    agent("agent-helper", "helper", "helper", "Subagente", "bot", "Ajuda os agentes", null),
  ],
  removed: [],
  examples: [],
  skills: [],
});

const LOGO_IDS = [
  "openai", "anthropic", "google", "xai", "deepseek", "qwen", "meta", "moonshotai", "moonshotai-cn", "mistral", "z-ai", "minimax",
  "minimax-cn", "nvidia", "amazon", "openrouter", "cohere", "ant-ling", "aion-labs", "sakana", "thinkingmachines", "xiaomi",
  "bytedance", "opencode", "opencode-go", "tencent", "upstage", "baidu", "liquid", "prism-ml", "recursive", "stepfun", "elorian",
  "fireworks", "ibm", "kt", "meituan", "motif", "particle", "perceptron", "radixark", "reflection", "reka", "relace", "scaledown",
  "typesafe", "claude_code", "vercel-ai-gateway", "groq", "together", "free", "uma-empresa-nova",
];

export function modelPickerFixtures(): Record<string, unknown> {
  const companies = PICKER_OPTIONS.companies;
  const asks = ASKED.filter((item): item is ModelSelection => item !== null);
  const conversations = [null, ...[asks[0], asks[4], asks[8], asks[10]].map((sent) => ({ sent: sent as ModelSelection, companies }))];

  return {
    "model-picker-options": PICKER_OPTIONS,
    "model-picker-agents": PERSON_AGENTS,
    "model-picker": {
      texts: texts(),
      waitingTexts: MODEL_WAITING_TEXTS,
      effortLabels: EFFORT_LABELS,
      title: TARGETS.map((target) => ({ target, result: pickerTitle(target) })),
      agentKind: (["receiver", "checker", "helper"] as const).map((kind) => ({ kind, result: agentPickerKind(kind) })),
      privateProviders: PRIVATE,
      allowed: KINDS.flatMap((kind) =>
        [[], PRIVATE].map((providers) => ({ kind, providers, result: companiesOf(allowedCompanies(companies, kind, providers)) }))),
      findChoice: asks.map((asked) => {
        const found = findChoice(companies, asked);
        return { asked, result: found ? { company: found.company.id, model: found.model.id, connection: found.connection.name } : null };
      }),
      sent: asks.flatMap((asked) => MEMORIES.map((kept) => ({ asked, memory: kept, result: selectionOf(sentSelection(asked, companies, kept)) }))),
      chooseEntry: ASKED.flatMap((asked) =>
        MEMORIES.slice(0, 3).flatMap((kept) =>
          MODELS.map((model) => ({ asked, memory: kept, model: model.id, result: pickedOf(chooseEntry(asked, model, companies, kept)) })))),
      chooseConnection: asks.flatMap((asked) => {
        const choice = findChoice(companies, asked);
        return (choice?.model.connections ?? []).flatMap((target) =>
          MEMORIES.slice(0, 3).map((kept) => ({
            asked, memory: kept, provider: target.provider, result: pickedOf(chooseConnection(asked, target, companies, kept)),
          })));
      }),
      chooseLevel: asks.slice(0, 3).map((asked) => ({ asked, memory: MEMORIES[2], effort: "low", result: pickedOf(chooseLevel(asked, "low", memory(MEMORIES[2]))) })),
      chooseThinking: [true, false].map((on) => ({
        asked: asks[4], memory: MEMORIES[3], model: "anthropic/claude-haiku-5.5", on,
        result: pickedOf(chooseThinking(asks[4] as ModelSelection, "anthropic/claude-haiku-5.5", on, MEMORIES[3] as PickerMemory)),
      })),
      chooseSwitch: [...asks.slice(0, 4), asks[11] as ModelSelection].flatMap((asked) =>
        (["fast", "ultracode", "noDataCollection"] as const).flatMap((id) =>
          [true, false].map((on) => ({ asked, memory: MEMORIES[2], id, on, result: pickedOf(chooseSwitch(asked, id, on, MEMORIES[2] as PickerMemory)) })))),
      storedView: ASKED.flatMap((stored) =>
        MEMORIES.map((kept) => {
          const view = storedView(stored, companies, kept);
          return { stored, memory: kept, result: { asked: view.asked && selectionOf(view.asked), memory: view.memory } };
        })),
      levelText: asks.map((sent) => ({ sent, result: levelText(sent, companies) })),
      effortControl: KINDS.flatMap((kind) =>
        ASKED.flatMap((asked) =>
          [memory(), MEMORIES[4] as PickerMemory].flatMap((kept) =>
            (asked === null ? conversations : [null]).map((conversation) => ({
              kind, asked, memory: kept, conversation: conversation?.sent ?? null,
              result: effortControl({ kind, asked, companies, memory: kept, conversation }),
            }))))),
      switches: KINDS.flatMap((kind) => ASKED.map((asked) => ({ kind, asked, result: pickerSwitches(kind, asked, companies) }))),
      subtitle: KINDS.flatMap((kind) =>
        ASKED.flatMap((asked) =>
          (asked === null ? conversations : [null]).map((conversation) => ({
            kind, asked, conversation: conversation?.sent ?? null, result: pickerSubtitle(kind, asked, companies, conversation),
          })))),
      blocks: FAVORITES.map((favorites) => ({
        favorites,
        result: modelBlocks(companies, favorites).map(({ rows, ...block }) => ({
          ...block, rows: rows.map((row) => ({ id: row.model.id, connections: row.model.connections.map((item) => item.provider) })),
        })),
      })),
      openingBlock: FAVORITES.flatMap((favorites) =>
        ASKED.map((asked) => {
          const blocks = modelBlocks(companies, favorites);
          return {
            favorites, asked, result: openingBlock(blocks, asked),
            marked: blocks.filter((block) => block.rows.some((row) => isChosen(row.model, asked))).map((block) => block.id),
          };
        })),
      search: FAVORITES.flatMap((favorites) =>
        // Cada aba busca só no que ela tem.
        modelBlocks(companies, favorites).flatMap(({ id: tab, rows }) =>
          QUERIES.map((query) => ({ favorites, tab, query, result: searchModels(rows, favorites, query).map((entry) => entry.model.id) })))),
      searchLimit: { companies: MANY, query: "llama", result: searchModels(modelBlocks(MANY, [])[1]?.rows ?? [], [], "llama").map((entry) => entry.model.id) },
      toggleFavorite: FAVORITES.flatMap((favorites) =>
        ["anthropic/claude-sonnet-5.6", "openai/o-lite", "sumiu/modelo"].map((id) => ({ favorites, id, result: toggleFavoriteId(favorites, id) }))),
      storedFavorites: STORED_TEXTS.map((raw) => ({ raw, result: readStored(raw) })),
      marks: LOGO_IDS.map((id) => ({ id, company: companyMark(id), provider: providerMark(id) })),
      marksSource: marksSourceHash(),
    },
  };
}
