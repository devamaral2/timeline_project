import { describe, expect, it } from "vitest";
import { freeUsageSettings } from "./free-usage";

const MODEL = "~deepseek/deepseek-flash-latest";

describe("freeUsageSettings", () => {
  it("com o modelo e um limite inteiro acima de zero ha uso gratis", () => {
    expect(freeUsageSettings({ FREE_MODEL: ` ${MODEL} `, FREE_REQUEST_LIMIT: " 20 " })).toEqual({ settings: { model: MODEL, limit: 20 } });
  });

  it.each<[string, string | undefined, string | undefined, string]>([
    ["sem o modelo", undefined, "20", "FREE_MODEL"],
    ["modelo em branco", " ", "20", "FREE_MODEL"],
    ["sem o limite", MODEL, undefined, "FREE_REQUEST_LIMIT"],
    ["limite zero", MODEL, "0", "FREE_REQUEST_LIMIT"],
    ["limite negativo", MODEL, "-1", "FREE_REQUEST_LIMIT"],
    ["limite fracionario", MODEL, "1.5", "FREE_REQUEST_LIMIT"],
    ["limite que nao e numero", MODEL, "vinte", "FREE_REQUEST_LIMIT"],
    ["limite em notacao cientifica", MODEL, "1e3", "FREE_REQUEST_LIMIT"],
  ])("%s: sem uso gratis, e o aviso diz o que falta", (_case, model, limit, named) => {
    const result = freeUsageSettings({ FREE_MODEL: model, FREE_REQUEST_LIMIT: limit });
    expect(result.settings).toBeUndefined();
    expect(result.warning).toContain(named);
  });
});
