import { describe, expect, it } from "vitest";
import { MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE, MODEL_RETIRED_CODE } from "./model.dto";
import { agentRunErrorText, agentRunModelError } from "./run-error-text";

describe("os erros do modelo da pessoa na execução", () => {
  it.each([
    [MODEL_KEY_MISSING_CODE, "Falta a chave do provedor Groq. Salve a chave em Configurações → Provedores."],
    [MODEL_KEY_REFUSED_CODE, "O provedor Groq recusou a sua chave. Salve outra em Configurações → Provedores."],
    [MODEL_RETIRED_CODE, "O modelo velho (Groq) não está mais disponível. Escolha outro em Configurações → Provedores."],
  ])("lê o código %s e devolve o texto próprio, sem o prefixo", (code, text) => {
    const error = `${code}: ${text}`;
    expect(agentRunModelError(error)).toEqual({ code, text });
    expect(agentRunErrorText(error)).toBe(text);
  });

  it("a mensagem sem texto depois do código fica vazia e não é tratada como outro erro", () => {
    expect(agentRunModelError(`${MODEL_RETIRED_CODE}:`)).toEqual({ code: MODEL_RETIRED_CODE, text: "" });
    expect(agentRunErrorText(`${MODEL_RETIRED_CODE}:`)).toBe("");
  });

  it.each([
    undefined,
    null,
    "",
    "sem modelo",
    "Defina AGENT_LLM_PROVIDER",
    "outro_code: era este modelo",
    `${MODEL_KEY_MISSING_CODE}_outro: x`,
  ])("outro erro (%s) não é do modelo e não se traduz", (error) => {
    expect(agentRunModelError(error)).toBeUndefined();
    expect(agentRunErrorText(error)).toBeUndefined();
  });
});
