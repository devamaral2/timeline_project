/**
 * Os casos aproveitados do `ai-memory` (https://github.com/akitaonrails/ai-memory, licenca MIT, Copyright (c) 2026 Fabio
 * Akita), commit c5dce89ccde4a67dfbb9b0888db2d2420ac13742: `fixtures/ai-memory-vectors.json` e o
 * `tests/fixtures/sanitizer_vectors.json` de la, sem mudanca, com o aviso em `fixtures/ai-memory-LICENSE`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { maskSensitiveData, sanitize } from "./index";

interface Vectors {
  credentials: (string | string[])[];
  credential_fields: { input: string; secret: string; kept?: string[] }[];
  invisibles: string[];
  key_body_line: string;
  key_blocks: { input: string; kept: string[] }[];
  unchanged: string[];
}

const vectors = JSON.parse(readFileSync(join(__dirname, "fixtures/ai-memory-vectors.json"), "utf8")) as Vectors;
const credentials = vectors.credentials.map((entry) => (Array.isArray(entry) ? entry.join("") : entry));

/**
 * Ficam de fora so os vetores que dependem de decodificar os escapes de JSON (`\u200b`, `\u0069` escritos como texto):
 * e o transporte que o `ai-memory` acrescenta ao guardar um resultado de ferramenta, e aqui o texto chega como a pessoa
 * o escreveu.
 */
const fields = vectors.credential_fields.filter((field) => !field.input.includes("a\\u0069m_"));

describe("ai-memory: credenciais", () => {
  it.each(credentials)("recusa e mascara %s", (credential) => {
    for (const text of [credential, `guarda isso: ${credential} por favor`]) {
      expect(sanitize(text)).toMatchObject({ ok: false, reason: "sensitive_data" });
      expect(maskSensitiveData(text)).not.toContain(credential);
    }
  });

  it.each(credentials.flatMap((credential) => vectors.invisibles.map((invisible) => [credential, invisible] as const)))(
    "um caractere invisivel no meio nao esconde %s",
    (credential, invisible) => {
      const middle = Math.floor(credential.length / 2);
      const hidden = credential.slice(0, middle) + invisible + credential.slice(middle);
      expect(sanitize(hidden)).toEqual(sanitize(credential));
      const masked = maskSensitiveData(`antes ${hidden} depois`);
      expect(masked).not.toContain(credential.slice(middle));
      expect(masked.startsWith("antes ")).toBe(true);
      expect(masked.endsWith(" depois")).toBe(true);
    },
  );
});

describe("ai-memory: campos de credencial", () => {
  it.each(fields)("mascara $input", ({ input, secret, kept }) => {
    const masked = maskSensitiveData(input);
    expect(masked).not.toContain(secret);
    for (const span of kept ?? []) expect(masked).toContain(span);
  });
});

describe("ai-memory: blocos de chave privada", () => {
  it.each(vectors.key_blocks)("recusa e mascara o bloco $input", ({ input, kept }) => {
    expect(sanitize(input)).toEqual({ ok: false, reason: "sensitive_data", kind: "private_key" });
    const masked = maskSensitiveData(input);
    expect(masked).not.toContain(vectors.key_body_line);
    for (const span of kept) expect(masked).toContain(span);
  });
});

describe("ai-memory: o que fica como esta", () => {
  it.each(vectors.unchanged)("nao recusa nem mascara %j", (text) => {
    expect(sanitize(text)).toEqual({ ok: true });
    expect(maskSensitiveData(text)).toBe(text);
  });
});
