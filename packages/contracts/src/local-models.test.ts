import { describe, expect, it } from "vitest";
import { LOCAL_MODEL_CATALOG, localModelCatalogItems } from "./local-models";

describe("o catalogo dos modelos do computador", () => {
  it("lista os modelos na ordem das telas, com o 4B logo depois do 9B", () => {
    expect(LOCAL_MODEL_CATALOG.map((model) => model.id)).toEqual(["bonsai-2-9b", "bonsai-2-4b", "gemma-4-e4b", "qwen3-5-9b", "gpt-oss-20b"]);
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

  it("a API entrega so o que a tela mostra: nada de repositorio, revisao nem sha256", () => {
    const [first] = localModelCatalogItems();
    expect(Object.keys(first ?? {}).sort()).toEqual(["bytes", "company", "companyId", "id", "name"]);
    expect(localModelCatalogItems()).toHaveLength(LOCAL_MODEL_CATALOG.length);
  });
});
