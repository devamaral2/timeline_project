import { describe, expect, test } from "vitest";
import { type ConnectionModel, modelCompanies, type ProviderConnections } from "./model-companies";

const model = (id: string, name = id, extra: Partial<ConnectionModel> = {}): ConnectionModel => ({ id, name, efforts: ["low", "high"], fast: false, ultracode: false, ...extra });
const connections = (provider: string, name: string, ...models: ConnectionModel[]): ProviderConnections => ({ provider, name, models });

/** O retrato publicado: tambem os provedores que a pessoa nao ligou, que dizem de quem e cada modelo. */
const published = (...providers: ProviderConnections[]) => providers.map(({ provider, name, models }) => ({ id: provider, name, models }));

/** Empresa, modelo e as conexoes, na ordem em que a tela os desenha. */
const drawn = (connected: ProviderConnections[], catalog = published(...connected)) =>
  modelCompanies(connected, catalog).map((company) => [
    company.name,
    company.models.map((entry) => [entry.name, entry.connections.map((connection) => `${connection.provider}:${connection.model}`)]),
  ]);

const ANTHROPIC = connections("anthropic", "Anthropic", model("acme-one-4-5", "Claude One 4.5"));
const OPENROUTER = connections("openrouter", "OpenRouter",
  model("anthropic/acme-one-4.5", "Anthropic: Claude One 4.5"),
  model("openai/acme-two-6", "OpenAI: Two 6"),
  model("z-ai/acme-three", "Z.ai: Three"),
  model("unknown-lab/acme-four", "Unknown Lab: Four"),
);
const GO = connections("opencode-go", "OpenCode Go", model("acme-one-4-5", "Claude One 4.5"), model("acme-three", "Three"), model("acme-five", "Five"));

describe("o agrupamento por empresa", () => {
  test("o mesmo modelo de dois provedores aparece uma vez, com duas conexoes: o direto antes do OpenRouter, e ponto igual a hifen", () => {
    expect(drawn([OPENROUTER, ANTHROPIC])[1]).toEqual([
      "Anthropic",
      [["Claude One 4.5", ["anthropic:acme-one-4-5", "openrouter:anthropic/acme-one-4.5"]]],
    ]);
  });

  test("a empresa sai do prefixo, na ordem das empresas; sem empresa conhecida o modelo fica no grupo do provedor", () => {
    expect(drawn([OPENROUTER]).map(([name]) => name)).toEqual(["OpenAI", "Anthropic", "Z.ai", "OpenRouter"]);
    expect(drawn([OPENROUTER]).at(-1)).toEqual(["OpenRouter", [["Four", ["openrouter:unknown-lab/acme-four"]]]]);
  });

  test("um provedor que revende sem prefixo aprende a empresa com o catalogo, mesmo de um provedor nao ligado", () => {
    expect(drawn([GO], published(GO, OPENROUTER))).toEqual([
      ["Anthropic", [["Claude One 4.5", ["opencode-go:acme-one-4-5"]]]],
      ["Z.ai", [["Three", ["opencode-go:acme-three"]]]],
      ["OpenCode Go", [["Five", ["opencode-go:acme-five"]]]],
    ]);
  });

  test("provedor desligado nao aparece, mesmo estando no catalogo", () => {
    expect(drawn([ANTHROPIC], published(ANTHROPIC, OPENROUTER, GO))).toEqual([["Anthropic", [["Claude One 4.5", ["anthropic:acme-one-4-5"]]]]]);
  });

  test("o modelo padrao de cada provedor vai marcado na conexao dele, e so nela", () => {
    const anthropic = { ...connections("anthropic", "Anthropic", model("acme-big", "Big"), model("acme-small", "Small")), defaultModel: "acme-small" };
    const marked = modelCompanies([anthropic, OPENROUTER], published(anthropic, OPENROUTER))
      .flatMap((company) => company.models.flatMap((entry) => entry.connections))
      .filter((connection) => connection.providerDefault);
    expect(marked.map((connection) => `${connection.provider}:${connection.model}`)).toEqual(["anthropic:acme-small"]);
  });

  test("o Claude local se junta pelo id completo do apelido, vem primeiro e leva o que so ele tem; o padrao dele fica a parte", () => {
    const local = connections("claude_code", "Claude (local)",
      model("default", "Padrão do Claude (local)", { fast: false }),
      model("one", "One 4.5", { canonical: "acme-one-4-5-20261001", efforts: ["low", "xhigh"], fast: true, ultracode: true }),
    );
    const [company] = modelCompanies([ANTHROPIC, local], published(ANTHROPIC));
    expect(company?.models).toEqual([
      {
        id: "anthropic/acme-one-4-5",
        name: "Claude One 4.5",
        connections: [
          { provider: "claude_code", name: "Claude (local)", model: "one", efforts: ["low", "xhigh"], fast: true, ultracode: true },
          { provider: "anthropic", name: "Anthropic", model: "acme-one-4-5", efforts: ["low", "high"], fast: false, ultracode: false },
        ],
      },
      expect.objectContaining({ id: "anthropic/default", name: "Padrão do Claude (local)" }),
    ]);
  });

  test("dois modelos do mesmo provedor com o mesmo id sem prefixo ficam os dois", () => {
    const fireworks = connections("fireworks", "Fireworks", model("accounts/x/models/acme-six", "Six"), model("accounts/x/routers/acme-six", "Six router"));
    const [company] = modelCompanies([fireworks], published(fireworks));
    expect(company?.models.map((entry) => entry.connections.map((connection) => connection.model))).toEqual([["accounts/x/models/acme-six"], ["accounts/x/routers/acme-six"]]);
    expect(new Set(company?.models.map((entry) => entry.id)).size).toBe(2);
  });

  test("o uso gratis e um grupo proprio, no fim, e nao se junta ao modelo que a pessoa paga", () => {
    const free = connections("free", "Grátis", model("anthropic/acme-one-4.5", "Modelo grátis", { apart: true }));
    expect(drawn([free, ANTHROPIC])).toEqual([
      ["Anthropic", [["Claude One 4.5", ["anthropic:acme-one-4-5"]]]],
      ["Grátis", [["Modelo grátis", ["free:anthropic/acme-one-4.5"]]]],
    ]);
  });

  test("os outros modelos do uso gratis do administrador vao a empresa deles, depois da conexao paga; sem empresa, ao OpenRouter", () => {
    const free = connections("free", "Grátis",
      model("z-ai/acme-three", "Modelo grátis", { apart: true }),
      model("anthropic/acme-one-4.5", "Anthropic: Claude One 4.5"),
      model("unknown-lab/acme-four", "Unknown Lab: Four"),
    );
    expect(drawn([free, ANTHROPIC], published(ANTHROPIC, OPENROUTER))).toEqual([
      ["Anthropic", [["Claude One 4.5", ["anthropic:acme-one-4-5", "free:anthropic/acme-one-4.5"]]]],
      ["OpenRouter", [["Four", ["free:unknown-lab/acme-four"]]]],
      ["Grátis", [["Modelo grátis", ["free:z-ai/acme-three"]]]],
    ]);
  });
});
