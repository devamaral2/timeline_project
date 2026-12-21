import {
  ROUTER_SENSITIVE_DATA_TEXT, SENSITIVE_DATA_KINDS, sensitiveDataRunText, sensitiveDataText, UNTYPED_SENSITIVE_DATA_KIND,
} from "@repo/contracts";
import { SENSITIVE_KINDS, sensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { describe, expect, test } from "vitest";
import { refuseSensitiveData, SensitiveDataRefusedError } from "./sensitive-data";

describe("a recusa por dado sensivel na API", () => {
  test("a lista de tipos dos contratos e a do sanitizador", () => {
    expect([...SENSITIVE_DATA_KINDS]).toEqual([...SENSITIVE_KINDS]);
    expect(UNTYPED_SENSITIVE_DATA_KIND).toBe(UNTYPED_SENSITIVE_KIND);
  });

  test("cada tipo tem um texto proprio, que diz o tipo e como seguir", () => {
    const texts = SENSITIVE_DATA_KINDS.map((kind) => sensitiveDataText(kind));
    expect(new Set(texts).size).toBe(SENSITIVE_DATA_KINDS.length);
    for (const text of texts) expect(text).toMatch(/^Seu pedido parece ter .+\. Nada foi enviado nem gravado: tire o dado e tente de novo\.$/);
    expect(sensitiveDataText("password")).toContain("uma senha");
    expect(sensitiveDataText("cpf")).toContain("um CPF");
  });

  test("o erro que a execucao do worker guarda vira o mesmo texto, com o tipo", () => {
    for (const kind of SENSITIVE_KINDS) expect(sensitiveDataRunText(sensitiveDataMessage(kind))).toBe(sensitiveDataText(kind));
    // Sem o tipo, quem recusou foi a roteadora: o texto ja saiu do aparelho e ficou na conversa.
    expect(sensitiveDataRunText(sensitiveDataMessage(UNTYPED_SENSITIVE_KIND))).toBe(ROUTER_SENSITIVE_DATA_TEXT);
    expect(ROUTER_SENSITIVE_DATA_TEXT).not.toContain("Nada foi enviado");
    expect(sensitiveDataRunText("limit_reached: too many steps")).toBeUndefined();
    expect(sensitiveDataRunText(null)).toBeUndefined();
  });

  test("recusa o primeiro campo com valor, com o tipo, e nunca o valor", () => {
    let refused: unknown;
    try {
      refuseSensitiveData("Resumo do banco", `entre com a senha ${["Tr0ub4", "dor&3"].join("")}`);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(SensitiveDataRefusedError);
    expect(refused).toMatchObject({ status: 400, kind: "password", details: { code: "sensitive_data", kind: "password" } });
    expect(JSON.stringify(refused) + (refused as Error).message).not.toContain("Tr0ub4");
  });

  test("texto inofensivo passa", () => {
    expect(() => refuseSensitiveData("como crio uma senha forte?", "use sua-senha-aqui")).not.toThrow();
  });
});
