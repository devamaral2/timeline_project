import type { ModelOptionsDto } from "@repo/contracts";
import { beforeEach, expect, test } from "vitest";
import { MODEL_SELECTION_KEY, modelFooter, providerOffText, readStoredSelection } from "./model-selection";

const OPTIONS: ModelOptionsDto = {
  providers: [{
    id: "opencode_go",
    name: "OpenCode Go",
    models: [{ id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" }],
    defaultModel: "deepseek-v4.1-flash",
  }],
  efforts: ["low", "medium", "high", "max"],
  default: { provider: "opencode_go", model: "deepseek-v4.1-flash", effort: "medium" },
};

beforeEach(() => {
  window.localStorage.clear();
});

test("OpenCode Go has its own off notice and a footer with its name spelled out, like the Claude subscription", () => {
  expect(providerOffText("opencode_go")).toBe("O OpenCode Go não está ligado neste ambiente.");
  expect(modelFooter(OPTIONS, { provider: "opencode_go", model: "deepseek-v4.1-flash", effort: "medium" })).toBe("deepseek v4.1 flash · médio · opencode go");
  expect(modelFooter(null, { provider: "claude_code", model: "default", effort: "low" })).toBe("default · baixo · claude code");
});

test("a saved OpenCode Go choice and its remembered model are read back; the pi id (opencode-go) is not a provider", () => {
  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({
    current: { provider: "opencode_go", model: "glm-5.4", effort: "high" },
    models: { opencode_go: "glm-5.4", "opencode-go": "x" },
  }));
  expect(readStoredSelection()).toEqual({ current: { provider: "opencode_go", model: "glm-5.4", effort: "high" }, models: { opencode_go: "glm-5.4" } });

  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({ current: { provider: "opencode-go", model: "glm-5.4", effort: "high" }, models: {} }));
  expect(readStoredSelection()).toBeNull();
});
