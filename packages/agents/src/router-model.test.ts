import { describe, expect, it } from "vitest";
import { routerModelProblem, routerModelStatus } from "./router-model";

const catalog = [
  { id: "openrouter", name: "OpenRouter", models: [{ id: "deepseek/deepseek-v4-flash" }] },
  { id: "openai", name: "OpenAI", models: [{ id: "gpt-6.2-sol" }] },
];
const choice = { provider: "openrouter", model: "deepseek/deepseek-v4-flash" };
const connected = { connected: ["openrouter", "openai"], refused: [], catalog };

describe("routerModelProblem: o que pode ser o modelo do roteador (#481)", () => {
  it("um modelo do OpenRouter com a chave em vigor", () => {
    expect(routerModelProblem(choice, connected)).toBeUndefined();
  });

  it("outro provedor e recusado pela privacidade, mesmo com a chave em vigor", () => {
    const problem = routerModelProblem({ provider: "openai", model: "gpt-6.2-sol" }, connected);
    expect(problem?.code).toBe("model_privacy_unsupported");
    expect(problem?.message).toMatch(/OpenRouter/);
    expect(problem?.message).toMatch(/OpenAI/);
  });

  it.each([
    ["sem chave", { connected: [], refused: [] }, "model_key_missing"],
    ["com a chave recusada", { connected: [], refused: ["openrouter"] }, "model_key_refused"],
  ])("%s", (_name, keys, code) => {
    expect(routerModelProblem(choice, { ...keys, catalog })?.code).toBe(code);
  });

  it("modelo fora do catalogo", () => {
    expect(routerModelProblem({ provider: "openrouter", model: "sumiu" }, connected)?.code).toBe("model_retired");
  });
});

describe("routerModelStatus", () => {
  it.each([
    ["sem escolha vale o do app", undefined, ["openrouter"], [], "app"],
    ["da para usar", choice, ["openrouter"], [], "ready"],
    ["chave apagada", choice, [], [], "missing_key"],
    ["chave recusada", choice, [], ["openrouter"], "refused"],
    ["modelo aposentado", { provider: "openrouter", model: "sumiu" }, ["openrouter"], [], "retired"],
  ] as const)("%s", (_name, picked, keys, refused, status) => {
    expect(routerModelStatus({ choice: picked, connected: keys, refused, catalog })).toBe(status);
  });
});
