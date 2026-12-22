/**
 * As camadas de texto do `ai-memory` (`sanitize.rs`: `strip_control`, `Shadows`, `is_default_ignorable`, `emoji_tag_run_len`),
 * como se leem aqui: o que esconde um valor (caractere invisivel, sequencia de terminal, escape de JSON) nao o livra do
 * padrao, e a mascara tira do texto o que so serve para esconder. O que a pessoa escreveu nunca e trocado por `sanitize`.
 */
import { describe, expect, it } from "vitest";
import { maskSensitiveData, sanitize, stripHiddenText } from "./index";

// Todo valor daqui e inventado; os prefixos vao montados para nao parecerem chaves de verdade a quem varre o repositorio.
const join = (...parts: string[]) => parts.join("");
const SK = join("sk", "-proj-", "Q7mZ2vK9pL4xT8wR3nB6yH1c");
const BAK = join("ba", "k_", "Qm7ZkL2vX9pT4wR8nB3yH6cJ1dS5aG0eUfV7iO2xKq4");
const AKIA = join("AK", "IA", "Z7Q2M9K4P1X8T3VB");
const AIM_TAIL = "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV3iO7xKq";
const KEYS = [SK, BAK, AKIA];
const REFUSED = { ok: false, reason: "sensitive_data", kind: "api_key" } as const;

describe("o caractere que some nao cola o prefixo numa palavra", () => {
  it.each(KEYS.flatMap((key) => ["\u200b", "\u00ad", "\u202e", "\ufe0f", "\u{e0001}"].map((hidden) => [key, hidden] as const)))("%s depois de uma palavra e %j", (key, hidden) => {
    const text = `a chave${hidden}${key} vale`;
    expect(sanitize(text)).toEqual(REFUSED);
    expect(maskSensitiveData(text)).not.toContain(key.slice(8));
  });
});

describe("sequencias de terminal", () => {
  it.each(KEYS)("nao escondem %s", (key) => {
    for (const text of [`\u001b[32m${key}`, `cor \u001b[1;31m${key}\u001b[0m fim`, `\u001b]0;titulo\u0007${key}`, `\u001b]0;titulo\u001b\\${key}`, `\u001bM${key}`]) {
      expect(sanitize(text), JSON.stringify(text)).toEqual(REFUSED);
      expect(maskSensitiveData(text)).not.toContain(key.slice(8));
    }
  });

  it("uma sequencia no meio do valor nao o parte", () => {
    const text = `${SK.slice(0, 16)}\u001b[0m${SK.slice(16)}`;
    expect(sanitize(text)).toEqual(REFUSED);
    expect(maskSensitiveData(text)).toBe("[REDACTED:api_key]");
  });

  it("o corpo da sequencia sai com ela", () => {
    expect(maskSensitiveData("cor \u001b[1;31m\u001b[0m fim")).toBe("cor  fim");
  });
});

describe("escapes de JSON", () => {
  const decoded = [
    [`{"chave":"s\\u006b-proj-Q7mZ2vK9pL4xT8wR3nB6yH1c"}`, "api_key"],
    [`{"chave":"sk\\u002dproj-Q7mZ2vK9pL4xT8wR3nB6yH1c"}`, "api_key"],
    [`{"password":"\\u0054igre#2024"}`, "password"],
    [`{"cmd":"echo\\nminha senha é Tigre#2024"}`, "password"],
    [`{"cmd":"echo \\"minha senha é Tigre#2024\\""}`, "password"],
    [`"a\\u0069m_${AIM_TAIL}"`, "api_key"],
    [`"\\ud83d\\ude00 ${SK}"`, "api_key"],
  ] as const;

  it.each(decoded)("le o que o escape diz: %s", (text, kind) => {
    expect(sanitize(text)).toEqual({ ok: false, reason: "sensitive_data", kind });
    expect(maskSensitiveData(text)).toContain(`[REDACTED:${kind}]`);
  });

  it("a mascara nunca corta um escape ao meio", () => {
    const masked = maskSensitiveData(`{"token":"\\u00300123456789abcdef0123456789abcdef0123456789abcdef","ok":true}`);
    expect(masked).toBe(`{"token":"[REDACTED:api_key]","ok":true}`);
    expect(() => JSON.parse(masked)).not.toThrow();
  });

  it("um escape que nao e de JSON fica como esta", () => {
    for (const text of [String.raw`C:\temp\new\readme.txt`, String.raw`\underline{x} e \u12 e \ud800`, String.raw`a\\u0069m_${AIM_TAIL}`]) {
      expect(sanitize(text), text).toEqual({ ok: true });
      expect(maskSensitiveData(text)).toBe(text);
    }
  });
});

describe("a mascara tira o que so serve para esconder texto", () => {
  it("sequencias de terminal, NUL e sobreposicao de direcao", () => {
    const out = maskSensitiveData("red \u001b[31mtext\u001b[0m title \u001b]0;pwned\u0007bidi \u202ereversed\u202c nul \u0000end\n\ttabbed");
    expect(out).toBe("red text title bidi reversed nul end\n\ttabbed");
    expect(stripHiddenText("a\u202eb\u2066c\u2069d")).toBe("abcd");
  });

  it("caracteres de etiqueta fora de uma bandeira e operadores matematicos invisiveis", () => {
    expect(stripHiddenText("a\u{e0041}\u{e0042}b\u2061c\u2064d")).toBe("abcd");
  });

  it("um BOM depois do comeco sai, o do comeco fica", () => {
    expect(stripHiddenText("\ufeffcomeca\ufeffdepois")).toBe("\ufeffcomecadepois");
  });

  it("a bandeira da Escocia, o ZWJ, o ZWNJ e a hifen suave ficam", () => {
    for (const text of ["flag 🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f} Scotland", "family 👨\u200d👩\u200d👧 emoji", "می\u200cخواهم", "co\u00adoperate", "שלום\u200f world", "keycaps 1️⃣ #️⃣"]) {
      expect(stripHiddenText(text)).toBe(text);
      expect(maskSensitiveData(text)).toBe(text);
    }
  });

  it("uma bandeira sem o fim nao deixa as etiquetas passarem", () => {
    expect(stripHiddenText("🏴\u{e0067}\u{e0062} x")).toBe("🏴 x");
  });

  it("uma sequencia de terminal e um desvio de direcao antes da chave nao a escondem", () => {
    const text = `\u202eoi \u001b[31m${SK}`;
    expect(sanitize(text)).toEqual(REFUSED);
  });
});
