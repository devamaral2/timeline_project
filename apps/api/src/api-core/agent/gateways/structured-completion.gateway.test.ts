import { describe, expect, it } from "vitest";
import { jsonReply, withSchemaInstruction } from "./structured-completion.gateway";

// A chamada em si (orcamento, falhas, modelo escolhido) e do `PiStructuredCompletionGateway`; aqui ficam os auxiliares
// que todo provedor usa para ler a resposta.
describe("o formato da resposta estruturada", () => {
  it("le o JSON de uma resposta em texto, com ou sem cerca, e o formato pedido por escrito leva o schema", () => {
    expect(jsonReply("{\"a\":1}")).toEqual({ a: 1 });
    expect(jsonReply("Segue:\n```json\n{\"a\":{\"b\":[1,2]}}\n```\n")).toEqual({ a: { b: [1, 2] } });
    expect(() => jsonReply("sem objeto")).toThrow();
    expect(() => jsonReply("{\"a\":")).toThrow();
    expect(withSchemaInstruction("# Papel\nConsulta.", { type: "object" })).toBe(
      "# Papel\nConsulta.\n\n# Formato da resposta\nResponda só com um objeto JSON, sem texto antes ou depois e sem cercas de código, que siga este JSON Schema:\n{\"type\":\"object\"}",
    );
  });
});
