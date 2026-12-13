import { describe, expect, it } from "vitest";
import { parseFallbackCommand, promptOf } from "./commands";

describe("parseFallbackCommand", () => {
  it.each([
    ["fallback: pesquise o preco do dolar", "pesquise o preco do dolar"],
    ["  FALLBACK :  lista de mercado  ", "lista de mercado"],
    ["fallback:linha um\nlinha dois", "linha um\nlinha dois"],
  ])("tira o prefixo de %j", (text, request) => {
    expect(parseFallbackCommand(text)).toBe(request);
  });

  it.each(["fallback:", "fallback:   ", "o fallback: nao e comando", "fallbacks: x", "/app oi"])("%j nao e o comando", (text) => {
    expect(parseFallbackCommand(text)).toBeNull();
  });
});

describe("promptOf", () => {
  it("devolve o pedido sem o prefixo fallback: e sem o comando /app que sobrou no comeco", () => {
    expect(promptOf("fallback: pesquise isso")).toBe("pesquise isso");
    expect(promptOf("/app o que tenho amanha?")).toBe("o que tenho amanha?");
    expect(promptOf("/assistente  oi")).toBe("oi");
    expect(promptOf("  o que tenho amanha?  ")).toBe("o que tenho amanha?");
  });

  it("deixa como esta o texto que so cita o comando no meio, e o comando sozinho", () => {
    expect(promptOf("explique o comando /app")).toBe("explique o comando /app");
    expect(promptOf("/app")).toBe("/app");
  });
});
