import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelUnavailableError, resolveBuiltinModel } from "./builtin-model";

afterEach(() => vi.unstubAllEnvs());

/** Um modelo que existe no catalogo embutido do pi-ai e a variavel de ambiente da credencial do provedor dele. */
async function openRouterModel(): Promise<string> {
  const { builtinModels } = await import("@earendil-works/pi-ai/providers/all");
  const [first] = builtinModels().getModels("openrouter");
  if (!first) throw new Error("O catalogo do OpenRouter veio vazio");
  return first.id;
}

describe("resolveBuiltinModel", () => {
  it("recusa com clareza um provedor que o pi-ai nao conhece", async () => {
    await expect(resolveBuiltinModel({ provider: "nenhum", model: "x" })).rejects.toThrow(/provider "nenhum"/);
  });

  it("recusa um modelo que nao esta no catalogo do provedor", async () => {
    await expect(resolveBuiltinModel({ provider: "openrouter", model: "nao/existe" })).rejects.toBeInstanceOf(
      ModelUnavailableError,
    );
  });

  it("recusa um provedor sem credencial no ambiente, dizendo qual", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const model = await openRouterModel();
    await expect(resolveBuiltinModel({ provider: "openrouter", model })).rejects.toThrow(/no credentials/);
  });

  it("resolve o modelo quando ha credencial, sem chamar a rede", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "chave-de-teste");
    const model = await openRouterModel();
    const resolved = await resolveBuiltinModel({ provider: "openrouter", model });
    expect(resolved.model.id).toBe(model);
    expect(typeof resolved.streamFn).toBe("function");
  });
});
