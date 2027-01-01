import { expect, test } from "vitest";
import { companyMark, providerMark } from "./brand-mark";

/** As empresas com logo do desenho (spec #509); as demais levam a marca genérica. */
test("cada empresa e conexão tem o logo dela, e a desconhecida leva o genérico", () => {
  const companies = [
    "openai", "anthropic", "google", "xai", "deepseek", "qwen", "meta", "moonshotai", "mistral", "z-ai", "minimax", "nvidia", "amazon",
    "openrouter", "cohere", "ant-ling", "aion-labs", "sakana", "thinkingmachines", "xiaomi", "bytedance", "opencode", "tencent",
    "upstage", "baidu", "liquid", "prism-ml", "recursive", "stepfun", "elorian", "fireworks", "ibm", "kt", "meituan", "motif",
    "particle", "perceptron", "radixark", "reflection", "reka", "relace", "scaledown", "typesafe", "microsoft",
  ];
  expect(companies.filter((id) => companyMark(id) === "mais")).toEqual([]);
  expect([companyMark("anthropic"), providerMark("anthropic"), providerMark("claude_code")]).toEqual(["claude", "anthropic", "claude"]);
  expect(companyMark("uma-empresa-nova")).toBe("mais");
  expect(providerMark("free")).toBe("mais");
});
