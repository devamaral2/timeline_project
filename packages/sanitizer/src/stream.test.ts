/**
 * O texto que chega aos pedacos: um segredo partido em qualquer ponto sai trocado, o que se segura tem teto e o fim solta tudo.
 */
import { describe, expect, it } from "vitest";
import { createSecretStream, maskSecrets, STREAM_HOLD_MAX_CHARS } from "./index";

// Todo valor daqui e inventado; os prefixos vao montados para nao parecerem chaves de verdade a quem varre o repositorio.
const join = (...parts: string[]) => parts.join("");
const GH = join("gh", "p_", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV");
const SK = join("sk", "-proj-", "Q7mZ2vK9pL4xT8wR3nB6yH1c");
const PEM = [join("-----BEGIN ", "PRIVATE KEY-----"), "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV3iO7", join("-----END ", "PRIVATE KEY-----")].join("\n");

/** Passa os pedacos como o escritor do log os passa (solta a cada um) e devolve o que saiu, na ordem. */
function released(chunks: readonly string[]): string[] {
  const stream = createSecretStream();
  const out = chunks.map((chunk) => {
    stream.push(chunk);
    return stream.release() as string;
  });
  out.push(stream.flush() as string);
  return out.filter((text) => text !== "");
}

describe("createSecretStream", () => {
  it.each([
    ["token do GitHub", `o token é ${GH} e acabou`],
    ["chave sk-", `use ${SK} agora`],
    ["bearer", "Authorization: Bearer abc123def456ghi789 ok"],
    ["nome=valor", "a linha DB_PASSWORD=s3nhaDoBanco99 ficou"],
    ["endereco com senha", "vai em postgres://admin:SuperSecreta99@db.exemplo.invalid/prod hoje"],
    ["chave privada", `segue\n${PEM}\nfim`],
  ])("%s partido em qualquer posicao sai como no texto inteiro", (_name, text) => {
    const whole = maskSecrets(text);
    expect(whole).toContain("[REDACTED:");
    for (let at = 1; at < text.length; at += 1) {
      expect(released([text.slice(0, at), text.slice(at)]).join(""), `corte em ${at}`).toBe(whole);
    }
    expect(released([...text]).join(""), "um caractere por vez").toBe(whole);
  });

  it("duas chaves privadas seguidas, um caractere por vez: nenhuma linha de nenhuma sai", () => {
    const text = `${PEM}\n${PEM.replaceAll("Q7mZ", "W3rT")}\nfim`;
    const out = released([...text]);
    expect(out.join("")).toBe(maskSecrets(text));
    for (const piece of out) expect(piece).not.toMatch(/Q7mZ|W3rT|MIIEvQ/);
  });

  it("nenhum pedaco do segredo sai antes da hora", () => {
    for (const out of released([...`token ${GH} fim`])) expect(out).not.toContain("Q7mZ");
  });

  it("o texto comum sai sem esperar o fim: so a ultima palavra fica", () => {
    const stream = createSecretStream();
    stream.push("uma frase qualquer em andament");
    expect(stream.release()).toBe("uma frase qualquer em ");
    expect(stream.flush()).toBe("andament");
    expect(stream.flush()).toBe("");
  });

  it("uma corrida sem espacos nao segura mais que o teto, e o fim solta o resto", () => {
    const stream = createSecretStream();
    let out = "";
    let pushed = "";
    for (let index = 0; index < 300; index += 1) {
      const chunk = "abcdefghij".repeat(10);
      pushed += chunk;
      stream.push(chunk);
      out += stream.release();
      expect(pushed.length - out.length).toBeLessThanOrEqual(STREAM_HOLD_MAX_CHARS);
    }
    expect(out + stream.flush()).toBe(pushed);
  });

  it("um cabecalho de chave sem fim nao segura o texto para sempre", () => {
    const stream = createSecretStream();
    const text = `${join("-----BEGIN ", "PRIVATE KEY-----")} ${"palavra ".repeat(5000)}`;
    stream.push(text);
    const out = stream.release() as string;
    expect(text.length - out.length).toBeLessThanOrEqual(STREAM_HOLD_MAX_CHARS);
    expect(out + stream.flush()).toBe(maskSecrets(text));
  });

  it("depois do fim o texto seguinte nao herda o contexto do anterior", () => {
    const stream = createSecretStream();
    stream.push("DB_PASSWORD=");
    expect(stream.flush()).toBe("DB_PASSWORD=");
    stream.push("s3nhaDoBanco99 ");
    expect(stream.flush()).toBe("s3nhaDoBanco99 ");
  });

  it("soma a mascara por valor exato de quem chama", () => {
    const secret = "valor-carregado";
    const stream = createSecretStream({
      text: (value) => value.split(secret).join("[chave oculta]"),
      holdback: (value) => {
        for (let length = Math.min(secret.length - 1, value.length); length > 0; length -= 1) {
          if (secret.startsWith(value.slice(-length))) return length;
        }
        return 0;
      },
    });
    let out = "";
    for (const chunk of ["antes valor-carr", `egado depois ${GH} fim`]) {
      stream.push(chunk);
      out += stream.release();
    }
    expect(out + stream.flush()).toBe("antes [chave oculta] depois [REDACTED:api_key] fim");
  });

  it("milhares de pedacos pequenos nao travam", () => {
    const stream = createSecretStream();
    const started = performance.now();
    for (let index = 0; index < 20_000; index += 1) {
      stream.push("abc ");
      if (stream.fresh >= 400) stream.release();
    }
    stream.flush();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
