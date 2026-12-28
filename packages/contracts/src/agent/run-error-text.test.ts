import { describe, expect, it } from "vitest";
import {
  ADMIN_ONLY_MODEL_CODE, FREE_LIMIT_REACHED_CODE, FREE_STEP_LIMIT_CODE, FREE_UNAVAILABLE_CODE, MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE,
  MODEL_NO_CREDIT_CODE, MODEL_NO_ROOM_CODE, MODEL_RETIRED_CODE,
} from "./model.dto";
import { agentRunErrorText, agentRunModelError } from "./run-error-text";

describe("os erros do modelo da pessoa na execução", () => {
  it.each([
    [MODEL_KEY_MISSING_CODE, "Falta a chave do provedor Groq. Salve a chave em Configurações → Provedores."],
    [MODEL_KEY_REFUSED_CODE, "O provedor Groq recusou a sua chave. Salve outra em Configurações → Provedores."],
    [MODEL_NO_CREDIT_CODE, "A sua chave do provedor OpenRouter está sem crédito ou chegou ao limite de gasto. Aumente o limite no site do provedor ou escolha outro modelo."],
    [MODEL_NO_ROOM_CODE, "O pedido ocupou 33.131 dos 32.768 tokens de contexto do modelo Muse, e não sobrou espaço para a resposta."],
    [MODEL_RETIRED_CODE, "O modelo velho (Groq) não está mais disponível. Escolha outro em Configurações → Agentes."],
  ])("lê o código %s e devolve o texto próprio, sem o prefixo", (code, text) => {
    const error = `${code}: ${text}`;
    expect(agentRunModelError(error)).toEqual({ code, text });
    expect(agentRunErrorText(error)).toBe(text);
  });

  it.each([
    [FREE_LIMIT_REACHED_CODE, "Você já usou os seus 10 pedidos grátis. Salve a chave de um provedor em Configurações → Provedores para continuar."],
    [FREE_STEP_LIMIT_CODE, "O pedido grátis chegou ao limite de 30 passos do agente e foi encerrado."],
    [FREE_UNAVAILABLE_CODE, "O uso grátis está indisponível agora. Salve a chave de um provedor em Configurações → Provedores."],
    [ADMIN_ONLY_MODEL_CODE, "Este modelo só vale para quem administra o app."],
  ])("o erro do uso grátis %s também é lido, para a tarefa agendada e a transcrição levarem o motivo", (code, text) => {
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
