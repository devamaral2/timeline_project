import { describe, expect, it } from "vitest";
import { CONTENT_SOURCES, promptInjectionMessage, promptInjectionRunText, promptInjectionText } from "./prompt-injection";
import { agentRunErrorText } from "./run-error-text";
import { ROUTER_SENSITIVE_DATA_TEXT, sensitiveDataRunText, sensitiveDataSavedText, sensitiveDataText } from "./sensitive-data";

describe("a parada por prompt injection", () => {
  it("o texto diz por que parou, de onde veio e o endereço, que fecha a frase sem ponto depois", () => {
    expect(promptInjectionText({ source: "web", tool: "web_read", address: "http://exemplo.com/a?b=1" })).toBe(
      "Parei a execução: um conteúdo externo tentava dar ordens ao agente. Ele veio da web (ferramenta web_read) e não foi entregue ao agente. Endereço: http://exemplo.com/a?b=1",
    );
  });

  it("sem endereço, a frase termina na origem", () => {
    expect(promptInjectionText({ source: "gmail", tool: "read_email" })).toBe(
      "Parei a execução: um conteúdo externo tentava dar ordens ao agente. Ele veio do Gmail (ferramenta read_email) e não foi entregue ao agente.",
    );
  });

  it.each(CONTENT_SOURCES)("a origem %s tem um nome para a pessoa", (source) => {
    expect(promptInjectionText({ source, tool: "t" })).toMatch(/Ele veio d[aeo]/);
  });

  it("o erro da execução leva o código e o texto, e se lê de volta, com `:` e `(` no endereço", () => {
    const origin = { source: "terminal" as const, tool: "bash", address: "http://a.b:8080/x(1): y" };
    const error = promptInjectionMessage(origin);
    expect(error.startsWith("prompt_injection: ")).toBe(true);
    expect(promptInjectionRunText(error)).toBe(promptInjectionText(origin));
  });

  it.each([undefined, null, "", "Algo deu errado", "sensitive_data: the request carries a sensitive value (cpf)"])(
    "outro erro (%s) não é desta parada",
    (error) => expect(promptInjectionRunText(error)).toBeUndefined(),
  );

  it("`agentRunErrorText` traduz os dois erros com código e deixa o resto", () => {
    expect(agentRunErrorText(promptInjectionMessage({ source: "web", tool: "web_read" }))).toContain("da web");
    expect(agentRunErrorText("sensitive_data: the request carries a sensitive value (cpf)")).toBe(sensitiveDataSavedText("cpf"));
    expect(agentRunErrorText("The run reached the limit of 25 turns")).toBeUndefined();
  });
});

describe("a recusa da roteadora (tipo `other`)", () => {
  it("não diz que nada foi enviado: o texto já foi ao modelo e ficou na conversa", () => {
    expect(sensitiveDataRunText("sensitive_data: the request carries a sensitive value (other)")).toBe(ROUTER_SENSITIVE_DATA_TEXT);
    expect(ROUTER_SENSITIVE_DATA_TEXT).toBe(
      "Você está compartilhando um dado sensível, e foi por isso que o pedido foi barrado. O texto ficou na conversa: tire o dado e envie de novo.",
    );
  });

  it("a recusa do sanitizador e a sem tipo seguem como eram", () => {
    expect(sensitiveDataRunText("sensitive_data: the request carries a sensitive value (cpf)")).toBe(sensitiveDataSavedText("cpf"));
    expect(sensitiveDataText()).toContain("Nada foi enviado nem gravado");
    expect(sensitiveDataText()).toContain("Você está compartilhando um dado sensível");
  });
});
