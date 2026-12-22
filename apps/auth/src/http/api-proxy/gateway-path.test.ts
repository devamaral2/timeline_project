import { describe, expect, it } from "vitest";
import { RequestValidationError } from "../validation";
import { gatewayUrlOf } from "./gateway-path";

const BASE = "http://api.internal:3040";

describe("gatewayUrlOf: o caminho unico do gateway", () => {
  it.each([
    ["/api/tasks", "/api/tasks"],
    ["/api/tasks?limit=5", "/api/tasks"],
    ["/api/tasks/abc_123-XY", "/api/tasks/abc_123-XY"],
    // Ids legitimos que o produto codifica com `encodeURIComponent` seguem intactos.
    ["/api/ai/connections/conn%3Aone", "/api/ai/connections/conn%3Aone"],
    ["/api/tasks/a%20b", "/api/tasks/a%20b"],
    ["/api/tasks/caf%C3%A9", "/api/tasks/caf%C3%A9"],
    // Ponto dentro do nome nao e segmento de ponto.
    ["/api/tasks/a.b", "/api/tasks/a.b"],
    ["/api/tasks/..a", "/api/tasks/..a"],
    ["/api/tasks/...", "/api/tasks/..."],
    // O `%25` e um percentual literal: a API o decodifica uma vez so, e o resultado nao vira caminho.
    ["/api/tasks/%252e%252e", "/api/tasks/%252e%252e"],
  ])("aceita %s e devolve o caminho %s", (raw, pathname) => {
    expect(gatewayUrlOf(raw, BASE).pathname).toBe(pathname);
  });

  it("mantem a query e o endereco da API", () => {
    const url = gatewayUrlOf("/api/tasks?limit=5&x=%2e%2e", BASE);
    expect(url.origin).toBe(BASE);
    expect(url.search).toBe("?limit=5&x=%2e%2e");
  });

  it.each([
    "/api/ai/../tasks",
    "/api/ai/./tasks",
    "/api/ai/%2e%2e/tasks",
    "/api/ai/%2E%2E/tasks",
    "/api/ai/.%2e/tasks",
    "/api/ai/%2e./tasks",
    "/api/ai/%2e/tasks",
    "/api/ai/..",
    "/api/ai/%2e%2e",
    "/api/tasks/..%2ftasks",
    "/api/tasks/a%2Fb",
    "/api/tasks/a%2fb",
    "/api/tasks/a%5cb",
    "/api/tasks/a%5Cb",
    "/api/tasks/a\\b",
    "/api/tasks/..\\x",
    "/api/tasks/a%00b",
    "/api/tasks/%zz",
    "/api/tasks/%",
    "//evil.example/api/tasks",
    "http://evil.example/api/tasks",
    "api/tasks",
  ])("recusa %s com 400", (raw) => {
    expect(() => gatewayUrlOf(raw, BASE)).toThrow(RequestValidationError);
  });

  it("recusa o que nao tem caminho", () => {
    expect(() => gatewayUrlOf(undefined, BASE)).toThrow(RequestValidationError);
  });
});
