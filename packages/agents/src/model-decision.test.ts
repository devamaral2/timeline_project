import { describe, expect, it } from "vitest";
import {
  connectedProviderIds,
  defaultModelOfProvider,
  defaultModelStatus,
  decideModel,
  initialDefaultModel,
  MODEL_KEY_MISSING_CODE,
  MODEL_RETIRED_CODE,
  modelDecisionFailure,
  type DecisionProvider,
  type ModelDecisionInput,
} from "./model-decision";

const ANTHROPIC: DecisionProvider = {
  id: "anthropic",
  name: "Anthropic",
  defaultModel: "claude-haiku-5-5",
  models: [
    { id: "claude-haiku-5-5", efforts: ["low", "medium", "high"] },
    { id: "claude-opus-5-5", efforts: ["low", "medium", "high", "max"] },
  ],
};
const GROQ: DecisionProvider = {
  id: "groq",
  name: "Groq",
  defaultModel: "openai/gpt-oss-120b",
  models: [{ id: "openai/gpt-oss-120b", efforts: ["high"] }],
};
const CATALOG = [ANTHROPIC, GROQ];

const anthropic = { provider: "anthropic", model: "claude-opus-5-5", effort: "high" as const };
const groq = { provider: "groq", model: "openai/gpt-oss-120b", effort: "medium" as const };

describe("decideModel: a escolha da conversa vence o padrao da pessoa", () => {
  const cases: Array<[string, Omit<ModelDecisionInput, "connected" | "catalog">, string[], string]> = [
    ["sem escolha e sem padrao", {}, ["anthropic"], "not_configured"],
    ["sem nenhum provedor ligado", { default: anthropic }, [], "missing_key"],
    ["padrao com chave propria", { default: anthropic }, ["anthropic"], "ok"],
    ["escolha da conversa com chave propria", { conversation: anthropic, default: groq }, ["anthropic"], "ok"],
    ["escolha da conversa sem chave nao cai no padrao", { conversation: groq, default: anthropic }, ["anthropic"], "missing_key"],
    ["padrao sem chave", { default: groq }, ["anthropic"], "missing_key"],
    ["padrao de modelo aposentado", { default: { provider: "anthropic", model: "claude-velho", effort: "low" } }, ["anthropic"], "retired"],
    ["escolha de provedor fora do catalogo", { conversation: { provider: "nenhum", model: "x", effort: "low" }, default: anthropic }, ["anthropic", "nenhum"], "retired"],
    ["escolha aposentada vence modelo padrao valido", { conversation: { provider: "groq", model: "modelo-velho", effort: "high" }, default: anthropic }, ["anthropic", "groq"], "retired"],
  ];
  it.each(cases)("%s", (_label, input, connected, expected) => {
    const decision = decideModel({ ...input, connected, catalog: CATALOG });

    if (expected === "ok") {
      expect(decision).toMatchObject({
        ok: true,
        choice: input.conversation ?? input.default,
        source: input.conversation ? "conversation" : "default",
        credential: { owner: "person", provider: (input.conversation ?? input.default)?.provider },
      });
    } else {
      expect(decision).toMatchObject({ ok: false, reason: expected });
    }
  });

  it("a escolha da conversa decide a fonte e a credencial mesmo quando coincide com o padrao", () => {
    expect(decideModel({ conversation: anthropic, default: anthropic, connected: ["anthropic"], catalog: CATALOG })).toEqual({
      ok: true,
      choice: anthropic,
      source: "conversation",
      credential: { owner: "person", provider: "anthropic" },
    });
  });

  it("sem escolha da conversa, o padrao decide e a credencial e da pessoa", () => {
    expect(decideModel({ default: groq, connected: ["groq"], catalog: CATALOG })).toEqual({
      ok: true,
      choice: groq,
      source: "default",
      credential: { owner: "person", provider: "groq" },
    });
  });

  it("so o provedor escolhido precisa de chave: outro provedor ligado nao salva o padrao sem chave", () => {
    const decision = decideModel({ default: groq, connected: ["anthropic"], catalog: CATALOG });
    expect(decision).toMatchObject({ ok: false, reason: "missing_key", source: "default", providerName: "Groq" });
  });
});

describe("o erro proprio da decisao", () => {
  it("padrao sem chave tem o codigo model_key_missing", () => {
    const failure = modelDecisionFailure(decideModel({ default: groq, connected: [], catalog: CATALOG }));
    expect(failure).toEqual({ code: MODEL_KEY_MISSING_CODE, message: expect.stringContaining("Groq") });
  });

  it("sem escolha nem padrao tambem leva a pessoa aos provedores", () => {
    const failure = modelDecisionFailure(decideModel({ connected: [], catalog: CATALOG }));
    expect(failure).toEqual({ code: MODEL_KEY_MISSING_CODE, message: expect.stringContaining("Configurações → Provedores") });
  });

  it("modelo aposentado tem o codigo model_retired e nao troca de provedor", () => {
    const failure = modelDecisionFailure(
      decideModel({ default: { provider: "anthropic", model: "claude-velho", effort: "low" }, connected: ["anthropic", "groq"], catalog: CATALOG }),
    );
    expect(failure).toEqual({ code: MODEL_RETIRED_CODE, message: expect.stringContaining("claude-velho") });
  });

  it("decisao valida nao tem falha", () => {
    expect(modelDecisionFailure(decideModel({ default: anthropic, connected: ["anthropic"], catalog: CATALOG }))).toBeUndefined();
  });
});

describe("o padrao inicial e o estado para a tela", () => {
  it("o primeiro provedor ligado vira o padrao, com o modelo padrao dele e o esforco padrao", () => {
    expect(initialDefaultModel(CATALOG, ["groq", "anthropic"])).toEqual({
      provider: "groq",
      model: "openai/gpt-oss-120b",
      effort: "medium",
    });
    expect(initialDefaultModel(CATALOG, [])).toBeUndefined();
    expect(initialDefaultModel(CATALOG, ["servico-fora-do-catalogo"])).toBeUndefined();
  });

  it("a ordem das chaves aceitas decide qual foi a primeira ligada, e servicos ficam fora", () => {
    const records = [
      { name: "anthropic", slot: "current" as const, status: "valid" as const, savedAt: new Date(1000), checkedAt: new Date(2000) },
      { name: "composio", slot: "current" as const, status: "valid" as const, savedAt: new Date(500), checkedAt: new Date(500) },
      { name: "groq", slot: "current" as const, status: "valid" as const, savedAt: new Date(3000), checkedAt: new Date(3500) },
      { name: "openai", slot: "candidate" as const, status: "checking" as const, savedAt: new Date(100), checkedAt: null },
    ];
    expect(connectedProviderIds(CATALOG, records)).toEqual(["anthropic", "groq"]);
    expect(initialDefaultModel(CATALOG, connectedProviderIds(CATALOG, records))).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5" });
  });

  it("um provedor sem defaultModel declarado usa o primeiro modelo da lista", () => {
    expect(defaultModelOfProvider({ id: "x", models: [{ id: "b" }, { id: "a" }] })).toBe("b");
    expect(defaultModelOfProvider({ id: "x", defaultModel: "a", models: [{ id: "b" }, { id: "a" }] })).toBe("a");
    expect(defaultModelOfProvider({ id: "x", defaultModel: "nao-existe", models: [{ id: "b" }] })).toBe("b");
  });

  it("o estado do padrao para a tela distingue sem escolha, pronto, sem chave e aposentado", () => {
    expect(defaultModelStatus({ default: undefined, connected: [], catalog: CATALOG })).toBe("unset");
    expect(defaultModelStatus({ default: anthropic, connected: ["anthropic"], catalog: CATALOG })).toBe("ready");
    expect(defaultModelStatus({ default: groq, connected: ["anthropic"], catalog: CATALOG })).toBe("missing_key");
    expect(defaultModelStatus({ default: { provider: "anthropic", model: "claude-velho", effort: "low" }, connected: ["anthropic"], catalog: CATALOG })).toBe("retired");
  });
});
