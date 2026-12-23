import { expect, test, vi } from "vitest";
import { Logger, maskLogPatterns } from "./logger";

test("escreve cada nivel no canal que o Nest usava: log no stdout, aviso e erro no stderr", () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});

  try {
    const logger = new Logger("Pedidos");
    logger.log("comecou");
    logger.warn("quase");
    logger.error("falhou", "stack");

    expect(log).toHaveBeenCalledWith("[Pedidos] comecou");
    expect(warn).toHaveBeenCalledWith("[Pedidos] quase");
    expect(error).toHaveBeenCalledWith("[Pedidos] falhou", "stack");
  } finally {
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  }
});

test("sem contexto, a mensagem sai sem prefixo", () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    new Logger().log("oi");
    expect(log).toHaveBeenCalledWith("oi");
  } finally {
    log.mockRestore();
  }
});

test("a mascara por padroes passa na linha, nos textos e no que o console imprimiria de um objeto ou erro", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const stop = maskLogPatterns((text) => text.replaceAll("abc123", "***"));
  try {
    const failure = new Error("falhou com abc123");
    const clean = { n: 1 };
    new Logger("x").error("linha abc123", "extra abc123", { chave: "abc123" }, failure, clean, 7);

    const [line, extra, object, error, untouched, number] = log.mock.calls[0] ?? [];
    expect(line).toBe("[x] linha ***");
    expect(extra).toBe("extra ***");
    expect(object).toBe("{ chave: '***' }");
    expect(error).toContain("falhou com ***");
    expect(error).not.toContain("abc123");
    // O objeto de quem chamou nao muda, e o que nao tem segredo vai como veio.
    expect(failure.message).toBe("falhou com abc123");
    expect(untouched).toBe(clean);
    expect(number).toBe(7);
  } finally {
    stop();
    log.mockRestore();
  }
});
