import {
  ROUTER_SENSITIVE_DATA_TEXT, SENSITIVE_DATA_KINDS, sensitiveDataRunText, sensitiveDataSavedText, sensitiveDataText, UNTYPED_SENSITIVE_DATA_KIND,
} from "@repo/contracts";
import { SENSITIVE_KINDS, sensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { describe, expect, test } from "vitest";
import { refuseSensitiveData, SensitiveDataRefusedError } from "./sensitive-data";

describe("a recusa por dado sensivel na API", () => {
  test("a lista de tipos dos contratos e a do sanitizador", () => {
    expect([...SENSITIVE_DATA_KINDS]).toEqual([...SENSITIVE_KINDS]);
    expect(UNTYPED_SENSITIVE_DATA_KIND).toBe(UNTYPED_SENSITIVE_KIND);
  });

  test("cada tipo tem um texto proprio que diz que a pessoa compartilha um dado sensivel, o tipo, que foi por isso que o pedido foi barrado e como seguir", () => {
    const texts = SENSITIVE_DATA_KINDS.map((kind) => sensitiveDataText(kind));
    expect(new Set(texts).size).toBe(SENSITIVE_DATA_KINDS.length);
    for (const text of texts) {
      expect(text).toMatch(/^Você está compartilhando um dado sensível \(.+\), e foi por isso que o pedido foi barrado\. Nada foi enviado nem gravado: tire o dado e tente de novo\.$/);
    }
    expect(sensitiveDataText("password")).toContain("uma senha");
    expect(sensitiveDataText("cpf")).toContain("um CPF");
  });

  test("o erro que a execucao do worker guarda vira o mesmo texto, com o tipo", () => {
    for (const kind of SENSITIVE_KINDS) expect(sensitiveDataRunText(sensitiveDataMessage(kind))).toBe(sensitiveDataSavedText(kind));
    // Sem o tipo, quem recusou foi a roteadora: o texto ja saiu do aparelho e ficou na conversa.
    expect(sensitiveDataRunText(sensitiveDataMessage(UNTYPED_SENSITIVE_KIND))).toBe(ROUTER_SENSITIVE_DATA_TEXT);
    expect(ROUTER_SENSITIVE_DATA_TEXT).not.toContain("Nada foi enviado");
    // Depois do envio o pedido ja esta gravado: o texto nao diz que nada foi gravado, so que ficou na conversa.
    for (const kind of SENSITIVE_KINDS) {
      expect(sensitiveDataSavedText(kind)).not.toContain("Nada foi");
      expect(sensitiveDataSavedText(kind)).toContain("foi por isso que o pedido foi barrado");
      expect(sensitiveDataSavedText(kind)).toContain("O texto ficou na conversa");
    }
    expect(ROUTER_SENSITIVE_DATA_TEXT).toContain("foi por isso que o pedido foi barrado");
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
