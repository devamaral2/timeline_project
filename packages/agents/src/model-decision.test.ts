import { describe, expect, it } from "vitest";
import {
  decideModel,
  defaultModelProblem,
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

/** Todas as combinacoes de escolha da conversa, padrao e o estado da chave do provedor que vale. */
describe("decideModel: todas as combinacoes de chave, escolha da conversa e padrao", () => {
  type KeyState = "com chave" | "sem chave" | "chave recusada";
  const combinations = [true, false].flatMap((hasConversation) =>
    [true, false].flatMap((hasDefault) =>
      (["com chave", "sem chave", "chave recusada"] as KeyState[]).flatMap((winner) =>
        // O estado do provedor que NAO vale nao pode mudar o resultado.
        (["com chave", "sem chave"] as KeyState[]).map((other) => ({ hasConversation, hasDefault, winner, other })),
      ),
    ),
  );

  it.each(combinations)("conversa=$hasConversation padrao=$hasDefault chave=$winner outra=$other", ({ hasConversation, hasDefault, winner, other }) => {
    const chosen = hasConversation ? conversation : hasDefault ? personDefault : undefined;
    const winnerId = chosen?.provider;
    const otherId = winnerId === "anthropic" ? "groq" : "anthropic";
    const connected = [...(winner === "com chave" && winnerId ? [winnerId] : []), ...(other === "com chave" ? [otherId] : [])];
    const refused = winner === "chave recusada" && winnerId ? [winnerId] : [];

    const decision = decideModel({
      conversation: hasConversation ? conversation : undefined,
      default: hasDefault ? personDefault : undefined,
      connected,
      refused,
      catalog: CATALOG,
    });

    if (!chosen) expect(decision).toEqual({ ok: false, reason: "not_configured" });
    else if (winner === "com chave") {
      expect(decision).toEqual({
        ok: true,
        choice: chosen,
        source: hasConversation ? "conversation" : "default",
        credential: { owner: "person", provider: chosen.provider },
      });
    } else {
      expect(decision).toMatchObject({ ok: false, reason: winner === "sem chave" ? "missing_key" : "refused", choice: chosen });
    }
  });

  it.each<[string, Partial<ModelDecisionInput>]>([
    ["modelo que saiu do catalogo", { default: { provider: "anthropic", model: "velho", effort: "low" } }],
    ["provedor que saiu do catalogo", { default: { provider: "sumiu", model: "x", effort: "low" } }],
    ["a escolha aposentada nao cai no padrao valido", { conversation: { provider: "groq", model: "velho", effort: "low" }, default: conversation }],
  ])("%s pede outra escolha", (_label, input) => {
    expect(decideModel({ ...input, connected: ["anthropic", "groq"], catalog: CATALOG })).toMatchObject({ ok: false, reason: "retired" });
  });

  it("o claude_code da conversa nao e escolha das chamadas do pi: vale o padrao", () => {
    const claude: ModelChoice = { provider: "claude_code", model: "default", effort: "low" };
    expect(decideModel({ conversation: claude, default: personDefault, connected: ["groq"], catalog: CATALOG })).toMatchObject({
      ok: true,
      choice: personDefault,
      source: "default",
    });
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
    expect(decideModel({ default: after.default, ...after })).toMatchObject({ ok: false, reason: "missing_key" });
  });
});
