import { describe, expect, test } from "vitest";
import {
  effectiveEffort, effectiveSelection, MODEL_EFFORTS, type ModelCompanyDto, type ModelEffort, type ModelSelection,
} from "./model.dto";

describe("o nivel efetivo", () => {
  test.each<[ModelEffort, ModelEffort[], ModelEffort]>([
    ["high", ["low", "medium", "high"], "high"],
    ["max", ["low", "medium", "high", "xhigh"], "xhigh"],
    ["xhigh", ["high", "max"], "high"],
    ["low", ["high", "max"], "high"],
    ["medium", ["none", "high"], "high"],
    ["none", ["none", "high"], "none"],
    ["none", ["low", "high"], "low"],
    ["minimal", ["none", "low"], "low"],
    ["max", ["none"], "none"],
    ["max", [], "max"],
  ])("%s num modelo com %j vale %s", (requested, accepted, expected) => {
    expect(effectiveEffort(requested, accepted)).toBe(expected);
  });

  test("os niveis vao do menor ao maior", () => {
    expect(MODEL_EFFORTS).toEqual(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
  });
});

describe("a escolha como vai no pedido", () => {
  const companies: ModelCompanyDto[] = [{
    id: "acme", name: "Acme", models: [{
      id: "acme/one", name: "One", connections: [
        { provider: "claude_code", name: "Claude (local)", model: "one", efforts: ["low", "high"], fast: true, ultracode: false },
        { provider: "openrouter", name: "OpenRouter", model: "acme/one", efforts: ["low"], fast: false, ultracode: false, noDataCollection: true },
      ],
    }],
  }];
  const chosen: ModelSelection = { provider: "claude_code", model: "one", effort: "max", fast: true, ultracode: true };

  test("leva o nivel efetivo e so as chaves que a conexao tem", () => {
    expect(effectiveSelection(chosen, companies)).toEqual({ provider: "claude_code", model: "one", effort: "high", fast: true });
  });

  test("a exigencia de nao coletar dados so vai pela conexao que a aceita", () => {
    const asked: ModelSelection = { provider: "openrouter", model: "acme/one", effort: "low", noDataCollection: true };
    expect(effectiveSelection(asked, companies)).toEqual(asked);
    expect(effectiveSelection({ ...asked, provider: "claude_code", model: "one" }, companies)).toEqual({ provider: "claude_code", model: "one", effort: "low" });
  });

  test("sem a conexao nas opcoes, vai como esta", () => {
    expect(effectiveSelection({ ...chosen, model: "gone" }, companies)).toEqual({ ...chosen, model: "gone" });
  });
});
