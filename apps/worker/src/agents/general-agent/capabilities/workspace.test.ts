import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { isOutage, isRequestOverrun } from "./workspace";

/** O erro do `fetch` do Node: `TypeError: fetch failed` com o erro do undici (e o `code` dele) em `cause`. */
const fetchFailed = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) });

describe("isOutage", () => {
  it.each([
    ["conexao recusada", fetchFailed("ECONNREFUSED")],
    ["conexao derrubada", fetchFailed("ECONNRESET")],
    ["socket fechado do outro lado", fetchFailed("UND_ERR_SOCKET")],
    ["fetch failed sem codigo", new TypeError("fetch failed")],
    ["corpo cortado", new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })],
    ["500 do box", new StreamableHTTPError(500, "boom")],
    ["503 do box", new StreamableHTTPError(503, "unavailable")],
  ])("%s e queda: vale esperar o box voltar", (_name, error) => {
    expect(isOutage(error)).toBe(true);
  });

  it.each([
    ["400 do box (chave recusada)", new StreamableHTTPError(400, "invalid_idempotency_key")],
    ["401 do box (token recusado)", new StreamableHTTPError(401, "unauthorized")],
    ["erro do protocolo MCP", new McpError(ErrorCode.InvalidParams, "argumento invalido")],
    ["conexao fechada pelo cliente", new McpError(ErrorCode.ConnectionClosed, "Connection closed")],
    ["prazo da requisicao do cliente", new McpError(ErrorCode.RequestTimeout, "Request timed out")],
    ["corte do undici na resposta lenta", fetchFailed("UND_ERR_HEADERS_TIMEOUT")],
    ["erro qualquer", new Error("algo quebrou")],
    ["algo que nao e erro", "texto"],
  ])("%s nao e queda: vai ao modelo como erro da ferramenta", (_name, error) => {
    expect(isOutage(error)).toBe(false);
  });
});

describe("isRequestOverrun", () => {
  it("o prazo do cliente e o corte do undici (headers e corpo) sao prazo de requisicao estourado; queda e erro comum nao", () => {
    expect(isRequestOverrun(new McpError(ErrorCode.RequestTimeout, "Request timed out"))).toBe(true);
    expect(isRequestOverrun(fetchFailed("UND_ERR_HEADERS_TIMEOUT"))).toBe(true);
    expect(isRequestOverrun(fetchFailed("UND_ERR_BODY_TIMEOUT"))).toBe(true);
    expect(isRequestOverrun(fetchFailed("ECONNREFUSED"))).toBe(false);
    expect(isRequestOverrun(new Error("algo quebrou"))).toBe(false);
  });
});
