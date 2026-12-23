/**
 * O que vai para um registro (atualizacao de execucao, linha de log, pedido de resumo): so os segredos de formato conhecido saem; o que
 * o app precisa mostrar (CPF, cartao, telefone, caminho, frase) fica como veio.
 */
import { describe, expect, it } from "vitest";
import { hasSecretMask, maskSecrets, sanitizeEntry, sanitizeForRecord } from "./index";

// Todo valor daqui e inventado; os prefixos vao montados para nao parecerem chaves de verdade a quem varre o repositorio.
const join = (...parts: string[]) => parts.join("");
const GH = join("gh", "p_", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV");
const SK = join("sk", "-proj-", "Q7mZ2vK9pL4xT8wR3nB6yH1c");
const JWT = join("ey", "JhbGciOiJIUzI1NiJ9xx.", "eyJzdWIiOiIxMjM0NTY3ODkwIn0x.", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2");
const PEM = [join("-----BEGIN ", "PRIVATE KEY-----"), "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV3iO7", join("-----END ", "PRIVATE KEY-----")].join("\n");

describe("maskSecrets", () => {
  it.each([
    [`token ${GH} fim`, "token [REDACTED:api_key] fim"],
    [`OPENAI=${SK}`, "OPENAI=[REDACTED:api_key]"],
    [`Authorization: Bearer abc123def456ghi789`, "Authorization: Bearer [REDACTED:api_key]"],
    [`jwt ${JWT}`, "jwt [REDACTED:api_key]"],
    [`antes\n${PEM}\ndepois`, "antes\n[REDACTED:private_key]\ndepois"],
    ["postgres://admin:SuperSecreta99@db.exemplo.invalid/prod", "[REDACTED:url_credentials]db.exemplo.invalid/prod"],
    ["DB_PASSWORD=s3nhaDoBanco99", "DB_PASSWORD=[REDACTED:password]"],
    [`{"saida":"linha\\n${GH}"}`, `{"saida":"linha\\n[REDACTED:api_key]"}`],
  ])("troca o segredo de %j", (text, expected) => {
    expect(maskSecrets(text)).toBe(expected);
  });

  it.each([
    "CPF 529.982.247-25 do cliente",
    "cartao 4111 1111 1111 1111",
    "minha senha é Tigre#2024",
    "o PIN é 4821 e o codigo de verificacao 381552",
    "cat ~/.ssh/id_rsa",
    "telefone +55 11 91234-5678, e-mail pessoa@exemplo.invalid",
    "export SORT_KEY=nome",
    "o arquivo \u001b[32mverde\u001b[0m",
    '{"token": 123456789012345678901234567890123456}',
  ])("deixa como veio %j", (text) => {
    expect(maskSecrets(text)).toBe(text);
  });

  it("acha o segredo escondido por caractere invisivel ou sequencia de terminal", () => {
    for (const text of [`a chave\u200b${SK} vale`, `${SK.slice(0, 16)}\u001b[0m${SK.slice(16)}`]) {
      expect(maskSecrets(text), JSON.stringify(text)).not.toContain(SK.slice(16));
    }
  });
});

describe("sanitizeForRecord", () => {
  it("troca em qualquer profundidade, tambem o nome da propriedade, sem mexer no original", () => {
    const original = { a: [{ text: `x ${GH}` }], headers: { [GH]: 1 }, n: 2, d: new Date(0) };
    const clean = sanitizeForRecord(original);
    expect(JSON.stringify(clean)).not.toContain(GH);
    expect(clean.n).toBe(2);
    expect(original.a[0]?.text).toBe(`x ${GH}`);
  });

  it("devolve o proprio valor quando nao ha o que trocar", () => {
    const value = { a: [{ text: "nada" }] };
    expect(sanitizeForRecord(value)).toBe(value);
  });

  it("nao mexe nos bytes de uma imagem nem na assinatura opaca do provedor", () => {
    const image = { type: "image", mimeType: "image/png", data: `+EAAQmZ2vK9pL4xT8wR3nB6yH1c/${GH}` };
    const call = { type: "toolCall", thoughtSignature: `/${GH}` };
    const thinking = { type: "thinking", thinking: "penso", thinkingSignature: `/${GH}` };
    expect(sanitizeForRecord([image, call, thinking])).toEqual([image, call, thinking]);
  });

  it("o raciocinio alterado perde a assinatura opaca, que ja nao vale", () => {
    const clean = sanitizeForRecord({ type: "thinking", thinking: `vi ${GH}`, thinkingSignature: "assinatura" });
    expect(clean).toEqual({ type: "thinking", thinking: "vi [REDACTED:api_key]" });
  });

  it("a assinatura que e o item de raciocinio em JSON fica: so o texto legivel dela muda, e o cifrado nao", () => {
    const item = { type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: `vi ${GH}` }], encrypted_content: `/${GH}` };
    const clean = sanitizeForRecord({ type: "thinking", thinking: `vi ${GH}`, thinkingSignature: JSON.stringify(item) }) as { thinkingSignature: string };
    expect(JSON.parse(clean.thinkingSignature)).toEqual({ ...item, summary: [{ type: "summary_text", text: "vi [REDACTED:api_key]" }] });
    const untouched = { type: "thinking", thinking: "penso", thinkingSignature: JSON.stringify({ id: "rs_2", summary: [] }) };
    expect(sanitizeForRecord(untouched)).toBe(untouched);
  });

  it("uma linha do log sai com o tipo e a carga limpa", () => {
    expect(sanitizeEntry({ type: "message", payload: { text: GH } })).toEqual({ type: "message", payload: { text: "[REDACTED:api_key]" } });
    expect(sanitizeEntry({ type: "usage" })).toEqual({ type: "usage" });
  });

  it("hasSecretMask ve a marca em qualquer profundidade", () => {
    expect(hasSecretMask({ a: ["x [REDACTED:api_key]"] })).toBe(true);
    expect(hasSecretMask({ a: ["x"] })).toBe(false);
  });
});

describe("custo em texto grande", () => {
  it.each([
    ["ascii", "const x = foo(bar); // linha comum de codigo\n"],
    ["acentos", "A reunião de amanhã é às três, não esqueça o relatório.\n"],
    ["json", '{"nome":"ação","texto":"linha\\nseguinte \\"aspas\\""},'],
    ["quase um endereco", "a.a-a+"],
    ["quase um segredo", "password= sk- ghp_ eyJ bearer "],
  ])("um megabyte (%s) sai em menos de um segundo", (_name, unit) => {
    const text = unit.repeat(Math.ceil(1_000_000 / unit.length));
    const started = performance.now();
    maskSecrets(text);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
