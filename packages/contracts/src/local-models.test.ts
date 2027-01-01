import { describe, expect, it } from "vitest";
import { LOCAL_MODEL_CATALOG, localModelCatalogItems, localModelDescription, localModelSpec } from "./local-models";
import { MAX_MACHINE_MODELS } from "./machines";
import { machineModelUrl } from "./ollama-models";
import { machineModelSpecSchema, machinesSchema } from "./schemas";

describe("o catalogo dos modelos do computador", () => {
  it("lista os modelos na ordem das telas, com o 4B logo depois do 9B", () => {
    expect(LOCAL_MODEL_CATALOG.map((model) => model.id)).toEqual([
      "bonsai-2-9b", "bonsai-2-4b", "gemma-4-e4b", "qwen3-5-9b", "gpt-oss-20b",
      "gemma-3-4b", "gemma-4-e2b", "gemma-4-12b", "qwen3-5-2b", "qwen3-5-4b",
      "qwen3-8b", "qwen2-5-coder-7b", "qwen3-coder-30b", "deepseek-r1-8b", "deepseek-r1-14b",
      "llama-3-2-3b", "llama-3-1-8b", "mistral-7b", "mistral-nemo-12b", "mistral-small-3-2-24b",
      "phi-4-mini", "phi-4-14b", "granite-4-micro", "glm-4-7-flash",
    ]);
  });

  it("o Bonsai 2 4B e o arquivo Q2_0 lido na revisao fixada, da mesma empresa do 9B", () => {
    const [nine, four] = LOCAL_MODEL_CATALOG;
    expect(four).toMatchObject({
      repository: "prism-ml/Ternary-Bonsai-2-4B-gguf",
      revision: "50ebba61be85e5be07e8083db468ace0fc1bac43",
      file: "Ternary-Bonsai-2-4B-Q2_0.gguf",
      bytes: 1212103520,
      sha256: "64a5183b44921bdb5ac4a6f5f92007821d6ebe5c66997d3c147fd214ab9433d4",
      license: "Apache-2.0",
      minServerBuild: 11556,
    });
    expect([four?.company, four?.companyId]).toEqual([nine?.company, nine?.companyId]);
  });

  it("nenhum id, nome nem arquivo se repete, e so a revisao fixada (nunca uma ramificacao) e baixada", () => {
    for (const key of ["id", "name", "file", "sha256"] as const) {
      expect(new Set(LOCAL_MODEL_CATALOG.map((model) => model[key])).size).toBe(LOCAL_MODEL_CATALOG.length);
    }
    for (const model of LOCAL_MODEL_CATALOG) expect(model.revision).toMatch(/^[0-9a-f]{40}$/);
  });

  it("cabe no relato de um computador, que leva o catalogo inteiro", () => {
    expect(LOCAL_MODEL_CATALOG.length).toBeLessThanOrEqual(MAX_MACHINE_MODELS);
  });

  it("a API entrega so o que a tela mostra: nada de repositorio, revisao nem sha256", () => {
    const [first] = localModelCatalogItems();
    expect(Object.keys(first ?? {}).sort()).toEqual(["bytes", "company", "companyId", "description", "id", "name", "ramGb"]);
    expect(localModelCatalogItems()).toHaveLength(LOCAL_MODEL_CATALOG.length);
    expect(machinesSchema.safeParse({ machines: [], catalog: localModelCatalogItems() }).success).toBe(true);
  });

  it("cada um diz, numa frase, para que serve, e quanta memoria pede", () => {
    expect(new Set(LOCAL_MODEL_CATALOG.map((model) => model.description)).size).toBe(LOCAL_MODEL_CATALOG.length);
    const ram = new Map(localModelCatalogItems().map((model) => [model.id, model.ramGb]));
    expect([ram.get("bonsai-2-4b"), ram.get("llama-3-1-8b"), ram.get("deepseek-r1-14b"), ram.get("qwen3-coder-30b")]).toEqual([12, 16, 16, 32]);
  });

  it("o pedido de baixar um sugerido leva o arquivo da revisao fixada, e um id de fora nao leva nada", () => {
    for (const model of LOCAL_MODEL_CATALOG) {
      const spec = machineModelSpecSchema.parse(localModelSpec(model.id));
      expect(machineModelUrl(spec)).toBe(`https://huggingface.co/${model.repository}/resolve/${model.revision}/${model.file}`);
    }
    expect([localModelSpec("outro"), localModelDescription("outro")]).toEqual([null, null]);
  });
});
