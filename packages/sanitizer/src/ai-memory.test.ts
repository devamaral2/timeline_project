/**
 * Os casos aproveitados do `ai-memory` (https://github.com/akitaonrails/ai-memory, licenca MIT, Copyright (c) 2026 Fabio
 * Akita): `fixtures/ai-memory-vectors.json` e o `tests/fixtures/sanitizer_vectors.json` de la, sem mudanca, com o aviso em
 * `fixtures/ai-memory-LICENSE`. Conferidos contra o commit 7b2349d3d1eeea5e59ad5e1d35a0ed1ab9e3bcc0 (22/12/2026): o
 * `sanitize.rs` e os vetores nao mudaram desde o c5dce89ccde4a67dfbb9b0888db2d2420ac13742 de onde os padroes vieram, e o
 * arquivo daqui e igual byte a byte ao de la (`cmp` em `tests/fixtures/sanitizer_vectors.json`). Os casos de baixo vem dos
 * testes em Rust do mesmo arquivo (`crates/ai-memory-core/src/sanitize.rs`).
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

/** Todos os vetores de campo, os que escondem a chave em escapes de JSON (`a\u0069m_`, `\u200b`) tambem: a vista decodificada os le. */
const fields = vectors.credential_fields;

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

describe("ai-memory: o que os testes em Rust exigem", () => {
  const tail = "FAKEfake0123-_xy".repeat(3);

  it("o texto das notas e dos cabecalhos com um valor curto ou um nome so fica como esta", () => {
    for (const text of [
      "Access-Control-Allow-Credentials: true",
      "Idempotency-Key: abc",
      "note: the password is stored in 1Password",
      '{"token":"Hello","logprob":-0.12}',
      '{"tokens":1234,"token_count":1234567890}',
      '{"stdout":"{\\"token\\":\\"short-lived\\"}\\n"}',
      "token: the next word the model emits",
      "Continuation-Token: 0123456789abcdef0123456789abcdef0123456789",
      "let aim_target_position = aim_offset + 1;",
      "ams_ and aim_ are the key prefixes",
    ]) {
      expect(sanitize(text), text).toEqual({ ok: true });
      expect(maskSensitiveData(text), text).toBe(text);
    }
  });

  it("a chave do proprio ai-memory sai por onde estiver", () => {
    const hex = "0123456789abcdef".repeat(4);
    const key = `aim_${tail}`;
    const session = `ams_${tail}`;
    const spool = `{"stdout":"{\\"url\\":\\"http://127.0.0.1:0/hook\\",\\"auth_mode\\":\\"static\\",\\"token\\":\\"${hex}\\",\\"attempts\\":0}\\n","interrupted":false}`;
    const masked = maskSensitiveData(spool);
    expect(masked).not.toContain(hex);
    expect(JSON.parse(masked).interrupted).toBe(false);
    expect(JSON.parse(masked).stdout).toContain('"attempts":0}');
    for (const [text, secret] of [
      [`{"token":"${hex}"}`, hex],
      [`token = "${hex}"\n`, hex],
      [`token: '${hex}'\n`, hex],
      [`TOKEN=${hex}`, hex],
      [`{"token":"${key}","id":"k1"}`, key],
      [`$ cat hook-key\n${key}\n`, key],
      [`Cookie: ai_memory_session=${session}`, session],
    ] as const) {
      expect(maskSensitiveData(text)).not.toContain(secret);
      expect(maskSensitiveData(text)).toContain("[REDACTED:");
    }
  });

  it.each(["aim_", "ams_", "amk_"])("a chave %s colada numa palavra por um caractere tirado, uma cor ou um byte de URL sai", (prefix) => {
    const key = `${prefix}${tail}`;
    for (const glued of [`title\u0007${key}`, `title\u001b[32m${key}`, `word%20${key}`, `prefixword${key}`]) {
      expect(sanitize(glued), glued).toEqual({ ok: false, reason: "sensitive_data", kind: "api_key" });
      expect(maskSensitiveData(glued)).not.toContain(tail);
    }
  });

  it("uma chave da AWS depois de um byte de URL ou de um espaco sai", () => {
    for (const text of ["url?k=%20AKIAFAKEFAKEFAKEFAKE", "set AKIAFAKEFAKEFAKEFAKE here"]) {
      expect(maskSensitiveData(text), text).not.toContain("FAKEFAKE");
    }
  });

  it("regras que se cruzam saem inteiras, sem sobra da chave de fora", () => {
    const z19 = "Z".repeat(19);
    const a20 = "A".repeat(20);
    const z42 = "Z".repeat(42);
    expect(maskSensitiveData(`wordaim_${z19}_sk-${a20}`)).toBe("word[REDACTED:api_key]");
    const bearer = maskSensitiveData(`Authorization: Bearer aim_${z42}A.YYYYYYY`);
    expect(bearer).not.toContain("YYYYYYY");
    expect(bearer).not.toContain(z42);
    const jwt = `eyJ${"A".repeat(17)}_sk-${"B".repeat(20)}.${"C".repeat(16)}.${"D".repeat(16)}`;
    expect(maskSensitiveData(jwt)).toBe("[REDACTED:api_key]");
  });

  it("mascarar de novo o que ja foi mascarado nao muda nada", () => {
    const inputs = [...credentials, ...fields.map((field) => field.input), ...vectors.key_blocks.map((block) => block.input)];
    for (const input of inputs) {
      const once = maskSensitiveData(input);
      expect(maskSensitiveData(once), input).toBe(once);
    }
  });
});
