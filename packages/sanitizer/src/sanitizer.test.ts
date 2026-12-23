import { describe, expect, it } from "vitest";
import {
  maskSensitiveData,
  parseSensitiveDataMessage,
  sanitize,
  SENSITIVE_KINDS,
  sensitiveDataMessage,
  UNTYPED_SENSITIVE_KIND,
} from "./index";
import { HARMLESS, SENSITIVE } from "./testing/cases";

describe("sanitize: recusa o valor de verdade e diz o tipo", () => {
  it("tem ao menos 60 casos sensiveis e cobre todos os tipos", () => {
    expect(SENSITIVE.length).toBeGreaterThanOrEqual(60);
    expect(new Set(SENSITIVE.map(([, kind]) => kind))).toEqual(new Set(SENSITIVE_KINDS));
  });

  it.each(SENSITIVE)("recusa %j", (text, kind) => {
    expect(sanitize(text)).toEqual({ ok: false, reason: "sensitive_data", kind });
  });
});

describe("sanitize: nao recusa o que so fala do assunto", () => {
  it.each(HARMLESS)("deixa passar %j", (text) => {
    expect(sanitize(text)).toEqual({ ok: true });
  });
});

describe("a mensagem da execucao recusada", () => {
  it.each([...SENSITIVE_KINDS, UNTYPED_SENSITIVE_KIND] as const)("se le de volta: %s", (kind) => {
    expect(parseSensitiveDataMessage(sensitiveDataMessage(kind))).toBe(kind);
  });

  it("a recusa sem tipo (a da roteadora) nao e um dos tipos que o sanitizador acha", () => {
    expect(SENSITIVE_KINDS).not.toContain(UNTYPED_SENSITIVE_KIND);
    expect(sensitiveDataMessage(UNTYPED_SENSITIVE_KIND)).toBe("sensitive_data: the request carries a sensitive value (other)");
  });

  it("outro erro nao e recusa", () => {
    expect(parseSensitiveDataMessage("sensitive_data: something else")).toBeUndefined();
  });
});

describe("maskSensitiveData", () => {
  it("troca so o valor pela marca do tipo", () => {
    expect(maskSensitiveData("minha senha é Tigre#2024, ok?")).toBe("minha senha é [REDACTED:password], ok?");
    expect(maskSensitiveData("postgres://admin:SuperSecreta99@db.exemplo.invalid/prod")).toContain("[REDACTED:url_credentials]");
  });

  it("esconde as credenciais do produto e do 1Password soltas no texto", () => {
    const join = (...parts: string[]) => parts.join("");
    const bak = join("ba", "k_", "Qm7ZkL2vX9pT4wR8nB3yH6cJ1dS5aG0eUfV7iO2xKq4");
    const bdk = join("bd", "k_", "T8wR3nB6yH1cQ7mZ2vK9pL4xJ5dS0aG2eUfV3iO7xKq");
    const ops = join("op", "s_", "eyJzaWduSW5BZGRyZXNzIjoibXkuMXBhc3N3b3JkLmNvbSIsInVzZXJBdXRoIjp7Im1ldGhvZCI6IlNSUGctNDA5NiJ9");
    const masked = maskSensitiveData(`chave ${bak}, dispositivo ${bdk} e 1Password ${ops}.`);
    expect(masked).toBe("chave [REDACTED:api_key], dispositivo [REDACTED:api_key] e 1Password [REDACTED:api_key].");
  });

  it("os padroes largos mascaram e nunca recusam", () => {
    for (const text of ["cat ~/.ssh/id_rsa", "SOMETHING_SECRET=foo", "Authorization: Bearer abcdefghijklmnopqrst"]) {
      expect(maskSensitiveData(text), text).toContain("[REDACTED:");
      expect(sanitize(text), text).toEqual({ ok: true });
    }
  });

  it.each(SENSITIVE)("nada recusado sobrevive a mascara: %j", (text) => {
    expect(sanitize(maskSensitiveData(text))).toEqual({ ok: true });
  });

  it("deixa como veio o texto sem nada a mascarar", () => {
    // A mascara e mais larga de proposito: caminhos de credencial, tokens de exemplo, bloco fechado sem corpo e variaveis em _KEY.
    const wider = /[~/]\.(?:ssh|aws)|sk-|ghp_|AKIA|SORT_KEY|changeme|BEGIN PRIVATE KEY----- \.\.\./;
    for (const text of HARMLESS.filter((item) => !wider.test(item))) expect(maskSensitiveData(text), text).toBe(text);
  });
});

describe("o valor nunca volta", () => {
  it.each(SENSITIVE)("a resposta nao traz o valor de %j", (text) => {
    const result = JSON.stringify(sanitize(text));
    for (const word of text.split(/[\s"']+/).filter((item) => item.length >= 6 && /\d/.test(item))) expect(result).not.toContain(word);
  });
});

describe("uma tabela colada no chat", () => {
  /** 200 linhas com data, nome, preco no formato brasileiro, um inteiro e outro preco, como um extrato. */
  const table = (join: (cells: string[]) => string) =>
    Array.from({ length: 200 }, (_, index) =>
      join([
        `${String((index % 28) + 1).padStart(2, "0")}/12/2026`,
        `Item ${index + 1}`,
        `${1 + (index % 9)}.${String((index * 37) % 1000).padStart(3, "0")},${String((index * 7) % 100).padStart(2, "0")}`,
        String((index * 113) % 9999),
        `${(index * 53) % 2000},40`,
      ]),
    ).join("\n");

  it.each([
    ["ponto e virgula", (cells: string[]) => cells.join(";")],
    ["tabulacao", (cells: string[]) => cells.join("\t")],
    ["barras", (cells: string[]) => `| ${cells.join(" | ")} |`],
    ["espacos", (cells: string[]) => cells.join(" ")],
  ])("com %s nao e confundida com cartao, documento ou chave", (_name, join) => {
    expect(sanitize(table(join))).toEqual({ ok: true });
  });
});
