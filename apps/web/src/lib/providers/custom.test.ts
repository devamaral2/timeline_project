import { describe, expect, test } from "vitest";
import { createCustomProviderInputSchema, updateCustomProviderInputSchema } from "@repo/contracts/schemas";
import { customProviderFixture } from "@/test/fake-api/providers";
import {
  type CustomApiDraft, customApiAddress, customApiDraft, customApiInput, customApiProblem, customApiProvider, customApiSummary, emptyCustomModel,
} from "./custom";

const draft = (patch: Partial<CustomApiDraft> = {}): CustomApiDraft => ({
  ...customApiDraft(), name: "Teste", baseUrl: "https://models.exemplo.com/v1", models: [{ ...emptyCustomModel(), id: "modelo-1" }], ...patch,
});
const model = (patch: Partial<ReturnType<typeof emptyCustomModel>>) => draft({ models: [{ ...emptyCustomModel(), id: "modelo-1", ...patch }] });

describe("o formulário de uma API personalizada", () => {
  test("o que passa aqui passa no contrato da API", () => {
    expect(customApiProblem(draft(), true)).toBeUndefined();
    expect(createCustomProviderInputSchema.safeParse({ ...customApiInput(draft()), baseUrl: draft().baseUrl }).success).toBe(true);
    expect(updateCustomProviderInputSchema.safeParse(customApiInput(draft())).success).toBe(true);
  });

  test.each([
    ["sem nome", draft({ name: "  " }), { field: "name" }],
    ["endereço sem https", draft({ baseUrl: "http://models.exemplo.com" }), { field: "baseUrl" }],
    ["endereço com senha", draft({ baseUrl: "https://a:b@models.exemplo.com" }), { field: "baseUrl" }],
    ["modelo sem id", model({ id: "" }), { field: "id", model: 0 }],
    ["id com espaço", model({ id: "modelo um" }), { field: "id", model: 0 }],
    ["id repetido", draft({ models: [{ ...emptyCustomModel(), id: "a" }, { ...emptyCustomModel(), id: " a " }] }), { field: "id", model: 1 }],
    ["contexto que não é número", model({ contextWindow: "128k" }), { field: "contextWindow", model: 0 }],
    ["resposta máxima zero", model({ maxTokens: "0" }), { field: "maxTokens", model: 0 }],
    ["chave curta", draft({ key: "abc" }), { field: "key" }],
    ["chave com espaço no meio", draft({ key: "sk-teste 0000" }), { field: "key" }],
  ])("%s é um problema no campo certo", (_name, wrong, expected) => {
    expect(customApiProblem(wrong, true)).toMatchObject(expected);
  });

  test("ao editar, o endereço não é conferido: ele não muda", () => {
    expect(customApiProblem(draft({ baseUrl: "" }), false)).toBeUndefined();
  });

  test("o Bearer só é uma escolha no formato da Anthropic", () => {
    expect(customApiInput(draft({ authHeader: false })).authHeader).toBe(true);
    expect(customApiInput(draft({ api: "anthropic-messages", authHeader: false })).authHeader).toBe(false);
  });

  test("editar começa com o que está salvo, e o nome igual ao id fica vazio", () => {
    const saved = customProviderFixture("custom-a", "Minha API", {
      models: [{ id: "m", name: "m", reasoning: true, images: false, contextWindow: 200_000, maxTokens: 8192 }],
    });
    expect(customApiDraft(saved)).toMatchObject({ name: "Minha API", key: "", models: [{ id: "m", name: "", contextWindow: "200000", maxTokens: "8192", reasoning: true }] });
  });

  test("a linha mantém as chaves ao salvar, e mostra o endereço e os modelos", () => {
    const before = customProviderFixture("custom-a", "Minha API", {}, { connected: true });
    const after = customApiProvider({ id: "custom-a", name: "Outra", ...before.custom! }, before);
    expect(after).toMatchObject({ name: "Outra", connected: true, defaultModel: "modelo-1" });
    expect(customApiAddress(before.custom!)).toBe("models.exemplo.com/v1");
    expect(customApiSummary({ api: "anthropic-messages", models: [...before.custom!.models, ...before.custom!.models] })).toBe("Anthropic, Messages · 2 modelos");
  });
});
