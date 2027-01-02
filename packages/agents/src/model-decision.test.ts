import { describe, expect, it } from "vitest";
import {
  decideModel,
  defaultModelProblem,
  FREE_PROVIDER,
  defaultModelStatus,
  initialDefaultModel,
  modelDecisionError,
  providerKeyStates,
  readModelState,
  type DecisionProvider,
  type ModelDecisionInput,
  type VaultKeyLike,
} from "./model-decision";
import type { ModelChoice } from "./model-catalog";

const CATALOG: DecisionProvider[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    defaultModel: "claude-haiku-5-5",
    models: [{ id: "claude-haiku-5-5", efforts: ["low", "medium", "high"] }, { id: "claude-opus-5-5", efforts: ["low", "medium", "high", "max"] }],
  },
  { id: "groq", name: "Groq", models: [{ id: "gpt-oss", efforts: ["high"] }, { id: "llama", efforts: [] }] },
];

const conversation: ModelChoice = { provider: "anthropic", model: "claude-opus-5-5", effort: "high" };
const personDefault: ModelChoice = { provider: "groq", model: "gpt-oss", effort: "high" };

/** Todas as combinacoes de escolha da conversa e padrao, cada um com o estado da sua chave e do seu modelo. */
describe("decideModel: todas as combinacoes de chave, escolha da conversa e padrao", () => {
  type State = "ausente" | "com chave" | "sem chave" | "chave recusada" | "aposentado";
  const STATES: readonly State[] = ["ausente", "com chave", "sem chave", "chave recusada", "aposentado"];
  const combinations = [...STATES, "claude_code" as const].flatMap((inConversation) => STATES.map((asDefault) => ({ inConversation, asDefault })));

  /** A escolha num estado: a da conversa e na Anthropic e o padrao no Groq, entao a chave de um nao e a do outro. */
  const choiceIn = (base: ModelChoice, state: State | "claude_code"): ModelChoice | undefined => {
    if (state === "ausente") return undefined;
    if (state === "claude_code") return { provider: "claude_code", model: "default", effort: "low" };
    return state === "aposentado" ? { ...base, model: "velho" } : base;
  };
  const providerIn = (base: ModelChoice, state: State | "claude_code", wanted: State): string[] => (state === wanted ? [base.provider] : []);
  const REASONS = { "sem chave": "missing_key", "chave recusada": "refused", aposentado: "retired" } as const;

  it.each(combinations)("conversa=$inConversation padrao=$asDefault", ({ inConversation, asDefault }) => {
    const decision = decideModel({
      conversation: choiceIn(conversation, inConversation),
      default: choiceIn(personDefault, asDefault),
      // Um modelo aposentado com o provedor ligado continua aposentado.
      connected: [
        ...providerIn(conversation, inConversation, "com chave"),
        ...providerIn(conversation, inConversation, "aposentado"),
        ...providerIn(personDefault, asDefault, "com chave"),
        ...providerIn(personDefault, asDefault, "aposentado"),
      ],
      refused: [...providerIn(conversation, inConversation, "chave recusada"), ...providerIn(personDefault, asDefault, "chave recusada")],
      catalog: CATALOG,
    });

    // O `claude_code` nao e escolha das chamadas do pi: com ele na conversa vale o padrao.
    const fromConversation = inConversation !== "ausente" && inConversation !== "claude_code";
    const source = fromConversation ? "conversation" : "default";
    const state = fromConversation ? inConversation : asDefault;
    if (state === "ausente") return expect(decision).toEqual({ ok: false, reason: "not_configured" });
    const chosen = choiceIn(fromConversation ? conversation : personDefault, state) as ModelChoice;
    if (state === "com chave") {
      return expect(decision).toEqual({ ok: true, choice: chosen, source, credential: { owner: "person", provider: chosen.provider } });
    }
    return expect(decision).toMatchObject({ ok: false, reason: REASONS[state], source, choice: chosen });
  });
});

describe("decideModel: o que saiu do catalogo", () => {
  it.each<[string, Partial<ModelDecisionInput>]>([
    ["modelo que saiu do catalogo", { default: { provider: "anthropic", model: "velho", effort: "low" } }],
    ["provedor que saiu do catalogo", { default: { provider: "sumiu", model: "x", effort: "low" } }],
    ["a escolha aposentada nao cai no padrao valido", { conversation: { provider: "groq", model: "velho", effort: "low" }, default: conversation }],
  ])("%s pede outra escolha", (_label, input) => {
    expect(decideModel({ ...input, connected: ["anthropic", "groq"], catalog: CATALOG })).toMatchObject({ ok: false, reason: "retired" });
  });
});

describe("o uso gratis e a terceira opcao (spec #436)", () => {
  const free = { model: "~deepseek/deepseek-flash-latest" };
  const appChoice = { provider: "openrouter", model: free.model, effort: "medium" };
  const decide = (input: Partial<ModelDecisionInput>) => decideModel({ connected: [], catalog: CATALOG, free, ...input });

  it("sem escolha na conversa e sem padrao, vale o modelo gratis, com a credencial do app", () => {
    expect(decide({})).toEqual({ ok: true, choice: appChoice, source: "free", credential: { owner: "app", provider: "openrouter" } });
  });

  it("um padrao sem chave, recusado ou aposentado falha: nunca cai no gratis", () => {
    expect(decide({ default: personDefault })).toMatchObject({ ok: false, reason: "missing_key", source: "default" });
    expect(decide({ default: personDefault, refused: ["groq"] })).toMatchObject({ ok: false, reason: "refused" });
    expect(decide({ default: { ...personDefault, model: "velho" }, connected: ["groq"] })).toMatchObject({ ok: false, reason: "retired" });
    expect(decide({ conversation })).toMatchObject({ ok: false, reason: "missing_key", source: "conversation" });
  });

  it("a conversa escolhe o gratis, distinto do OpenRouter com a chave da pessoa, mesmo com padrao ligado", () => {
    const chosen = { provider: FREE_PROVIDER, model: free.model, effort: "high" } as ModelChoice;
    expect(decide({ conversation: chosen, default: personDefault, connected: ["groq"] })).toEqual({
      ok: true,
      choice: { ...appChoice, effort: "high" },
      source: "conversation",
      credential: { owner: "app", provider: "openrouter" },
    });
    expect(decide({ conversation: { provider: "openrouter", model: free.model, effort: "high" } })).toMatchObject({ ok: false });
  });

  it("com o gratis desligado nao ha terceira opcao, e a escolha dele falha", () => {
    expect(decideModel({ connected: [], catalog: CATALOG })).toEqual({ ok: false, reason: "not_configured" });
    expect(decideModel({ connected: [], catalog: CATALOG, conversation: { provider: FREE_PROVIDER, model: free.model, effort: "low" } })).toMatchObject({ ok: false, reason: "retired" });
  });

  it("o claude_code na conversa nao e escolha das chamadas do pi: sem padrao, o gratis", () => {
    expect(decide({ conversation: { provider: "claude_code", model: "default", effort: "low" } })).toMatchObject({ ok: true, source: "free" });
  });
});

describe("o modelo do agente vem na frente (spec #509)", () => {
  const free = { model: "~app/gratis" };
  const agent: ModelChoice = { provider: "groq", model: "gpt-oss", effort: "high" };
  const decide = (input: Partial<ModelDecisionInput>) => decideModel({ agent, conversation, connected: ["anthropic", "groq"], catalog: CATALOG, free, ...input });

  it("vale o dele, com a chave da pessoa, mesmo com a conversa em outro ou no gratis", () => {
    expect(decide({})).toMatchObject({ ok: true, source: "agent", choice: agent, credential: { owner: "person", provider: "groq" } });
    expect(decide({ conversation: { provider: FREE_PROVIDER, model: free.model, effort: "low" } })).toMatchObject({ ok: true, choice: agent });
  });

  it.each([
    ["sem chave", { connected: ["anthropic"] }, "missing_key"],
    ["recusado", { connected: ["anthropic"], refused: ["groq"] }, "refused"],
    ["aposentado", { agent: { ...agent, model: "velho" } }, "retired"],
    ["gratis, que e do app", { agent: { provider: FREE_PROVIDER, model: free.model, effort: "low" as const } }, "retired"],
    ["claude_code, que nao e do pi", { agent: { provider: "claude_code", model: "default", effort: "low" as const } }, "retired"],
  ])("o que nao da para usar (%s) falha, sem cair na conversa nem no gratis", (_case, input, reason) => {
    expect(decide(input)).toMatchObject({ ok: false, source: "agent", reason });
  });
});

describe("o erro proprio", () => {
  const error = (input: Partial<ModelDecisionInput>) => modelDecisionError(decideModel({ connected: [], catalog: CATALOG, ...input }));

  it("comeca com o code, para a API o entregar ao cliente", () => {
    expect(error({ default: personDefault })).toMatch(/^model_key_missing: .*Groq.*Configurações → Provedores/);
    expect(error({ default: personDefault, refused: ["groq"] })).toMatch(/^model_key_refused: .*Groq/);
    expect(error({ default: { ...personDefault, model: "velho" } })).toMatch(/^model_retired: .*velho/);
    expect(error({})).toMatch(/^model_key_missing: /);
    expect(error({ default: personDefault, connected: ["groq"] })).toBeUndefined();
  });
});

const key = (name: string, at: number, extra: Partial<VaultKeyLike> = {}): VaultKeyLike => ({
  name,
  slot: "current",
  status: "valid",
  savedAt: new Date(at),
  checkedAt: new Date(at),
  ...extra,
});

describe("o padrao inicial, o que se grava e o estado para a tela", () => {
  it("as chaves em vigor saem na ordem em que foram aceitas; servicos e candidatas ficam fora", () => {
    const records = [
      key("groq", 3000),
      key("composio", 500),
      key("anthropic", 2000),
      key("openai", 100, { slot: "candidate", status: "checking" }),
    ];
    expect(providerKeyStates(CATALOG, records)).toEqual({ connected: ["anthropic", "groq"], refused: [] });
  });

  it("uma chave recusada so conta quando nao ha outra em vigor", () => {
    expect(providerKeyStates(CATALOG, [key("groq", 1, { status: "rejected" })])).toEqual({ connected: [], refused: ["groq"] });
    expect(providerKeyStates(CATALOG, [key("groq", 1), key("groq", 2, { slot: "candidate", status: "rejected" })])).toEqual({ connected: ["groq"], refused: [] });
  });

  it("o padrao inicial e o modelo padrao do primeiro provedor, num esforco que o modelo tem", () => {
    expect(initialDefaultModel(CATALOG, ["groq", "anthropic"])).toEqual({ provider: "groq", model: "gpt-oss", effort: "high" });
    expect(initialDefaultModel(CATALOG, ["anthropic"])).toEqual({ provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" });
    expect(initialDefaultModel(CATALOG, ["fora"])).toBeUndefined();
  });

  it("so se grava um padrao com chave, no catalogo e num esforco que o modelo tem", () => {
    const input = { connected: ["groq"], catalog: CATALOG };
    expect(defaultModelProblem(personDefault, input)).toBeUndefined();
    expect(defaultModelProblem({ provider: "groq", model: "llama", effort: "low" }, input)).toBeUndefined();
    expect(defaultModelProblem({ ...personDefault, effort: "low" }, input)).toMatchObject({ code: "invalid_input" });
    expect(defaultModelProblem(conversation, input)).toMatchObject({ code: "model_key_missing" });
    expect(defaultModelProblem({ ...personDefault, model: "velho" }, input)).toMatchObject({ code: "model_retired" });
    expect(defaultModelProblem({ provider: "claude_code", model: "default", effort: "low" }, input)).toBeDefined();
  });

  it("so o OpenRouter aceita a exigencia de nao coletar dados, e a leitura a devolve", async () => {
    const catalog = [...CATALOG, { id: "openrouter", name: "OpenRouter", models: [{ id: "z-ai/glm", efforts: [] }] }] as typeof CATALOG;
    const input = { connected: ["groq", "openrouter"], catalog };
    const choice: ModelChoice = { provider: "openrouter", model: "z-ai/glm", effort: "medium", noDataCollection: true };
    expect(defaultModelProblem(choice, input)).toBeUndefined();
    expect(defaultModelProblem({ ...personDefault, noDataCollection: true }, input)).toMatchObject({ code: "invalid_input" });

    const preferences = { get: async () => choice, setIfAbsent: async () => choice };
    const state = await readModelState({ catalog: async () => catalog, keys: async () => [key("openrouter", 1)], preferences }, "ana");
    expect(state.default).toEqual(choice);
    expect(decideModel(state)).toMatchObject({ ok: true, choice });
  });

  it("o estado para a tela", () => {
    const input = { connected: ["anthropic"], refused: ["groq"], catalog: CATALOG };
    expect(defaultModelStatus({ default: undefined, ...input })).toBe("unset");
    expect(defaultModelStatus({ default: conversation, ...input })).toBe("ready");
    expect(defaultModelStatus({ default: personDefault, ...input })).toBe("missing_key");
    expect(defaultModelStatus({ default: { ...conversation, model: "velho" }, ...input })).toBe("retired");
  });

  it("a primeira leitura grava o padrao, e apagar a chave dele nao troca de provedor", async () => {
    const saved = new Map<string, ModelChoice>();
    let records = [key("anthropic", 1000), key("groq", 2000)];
    const sources = {
      catalog: async () => CATALOG,
      keys: async () => records,
      preferences: {
        get: async (userId: string) => saved.get(userId),
        setIfAbsent: async (userId: string, choice: ModelChoice) => {
          if (!saved.has(userId)) saved.set(userId, choice);
          return saved.get(userId) as ModelChoice;
        },
      },
    };

    expect((await readModelState(sources, "ana")).default).toMatchObject({ provider: "anthropic" });
    records = [key("groq", 2000)];
    const after = await readModelState(sources, "ana");

    expect(after.default).toMatchObject({ provider: "anthropic" });
    expect(decideModel(after)).toMatchObject({ ok: false, reason: "missing_key" });
  });
});

describe("decideModel: o computador da pessoa como provedor (ADR 0107)", () => {
  const machine = (online: boolean): DecisionProvider => ({ id: "machine-1", name: "mesa-linux", machine: { online }, models: [{ id: "bonsai-2-4b", efforts: ["none", "medium"] }] });
  const choice: ModelChoice = { provider: "machine-1", model: "bonsai-2-4b", effort: "none" };
  const decide = (online: boolean, over: Partial<ModelChoice> = {}) => decideModel({ conversation: { ...choice, ...over }, connected: [], catalog: [...CATALOG, machine(online)] });

  it("ligado vale sem chave nenhuma", () => {
    expect(decide(true)).toEqual({ ok: true, choice, source: "conversation", credential: { owner: "person", provider: "machine-1" } });
  });

  it("desligado diz qual computador, sem trocar de modelo", () => {
    const decision = decide(false);
    expect(decision).toMatchObject({ ok: false, reason: "offline", choice });
    if (decision.ok) return;
    expect(modelDecisionError(decision)).toBe(
      "machine_offline: O computador mesa-linux está desligado. Abra o Candeia nele e tente de novo, ou escolha outro modelo.",
    );
  });

  it("um modelo que saiu do computador esta aposentado, ligado ou nao", () => {
    for (const online of [true, false]) expect(decide(online, { model: "excluido" })).toMatchObject({ ok: false, reason: "retired" });
  });
});
