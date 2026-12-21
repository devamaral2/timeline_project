import { expect, test, vi } from "vitest";
import { Logger, maskLogs } from "./logger";
import { SECRET_PLACEHOLDER, SecretMask } from "./secret-mask";

const KEY = "ck_live_0123456789abcdef";

const maskOf = (...secrets: string[]): SecretMask => {
  const mask = new SecretMask();
  for (const secret of secrets) mask.add(secret);
  return mask;
};

test("todo trecho igual a um segredo carregado vira o marcador, e o texto sem ele fica igual", () => {
  const mask = maskOf(KEY);

  expect(mask.text(`a ${KEY} b ${KEY}`)).toBe(`a ${SECRET_PLACEHOLDER} b ${SECRET_PLACEHOLDER}`);
  expect(mask.text("ck_live_0123")).toBe("ck_live_0123");
  expect(maskOf("curta").text("curta")).toBe("curta");
});

test("o segredo dentro de um JSON, com o escape, tambem sai", () => {
  const secret = 'abc"def\\ghi-123';

  expect(maskOf(secret).text(JSON.stringify({ erro: secret }))).toBe(`{"erro":"${SECRET_PLACEHOLDER}"}`);
});

test("holdback segura o rabo que pode ser o comeco de um segredo, e so ele", () => {
  const mask = maskOf(KEY);

  expect(mask.holdback("oi ck_live_01")).toBe("ck_live_01".length);
  expect(mask.holdback("oi c")).toBe(1);
  expect(mask.holdback("oi, tudo bem?")).toBe(0);
  expect(mask.holdback(KEY.slice(0, -1))).toBe(KEY.length - 1);
  expect(new SecretMask().holdback("ck_live_01")).toBe(0);
});

test("deep percorre listas, objetos e nomes de propriedade sem tocar no original", () => {
  const value = { [KEY]: [KEY, { n: 1, at: new Date(0), texto: `x${KEY}y` }] };
  const masked = maskOf(KEY).deep(value);

  expect(JSON.stringify(masked)).not.toContain(KEY);
  expect(Object.keys(masked)).toEqual([SECRET_PLACEHOLDER]);
  expect(Object.keys(value)).toEqual([KEY]);
});

test("error mascara mensagem, pilha, causa e propriedades no proprio objeto, sem trocar a classe", () => {
  class Recusado extends Error {
    detalhe = { corpo: `chave ${KEY}` };
  }
  const error = new Recusado(`401: ${KEY}`, { cause: new Error(`por dentro ${KEY}`) });

  const masked = maskOf(KEY).error(error);

  expect(masked).toBe(error);
  expect(masked).toBeInstanceOf(Recusado);
  expect([masked.message, masked.stack, (masked.cause as Error).message, masked.detalhe.corpo].join(" ")).not.toContain(KEY);
});

test("depois de clear nada mais e mascarado", () => {
  const mask = maskOf(KEY);
  mask.clear();

  expect(mask.text(KEY)).toBe(KEY);
});

test("o logger mascara enquanto a mascara esta ligada, e cada uma sai sozinha", () => {
  const lines: unknown[][] = [];
  const spy = vi.spyOn(console, "warn").mockImplementation((...data: unknown[]) => void lines.push(data));
  const other = "uma-outra-chave-qualquer";
  const offOne = maskLogs(maskOf(KEY));
  const offTwo = maskLogs(maskOf(other));
  const logger = new Logger("t");

  logger.warn(`falhou com ${KEY} e ${other}`, new Error(`erro ${KEY}`), { corpo: KEY });
  offOne();
  logger.warn(`${KEY} ${other}`);
  offTwo();

  const first = lines[0] ?? [];
  expect(JSON.stringify(first)).not.toContain(KEY);
  expect(first[1]).toBeInstanceOf(Error);
  expect(String((first[1] as Error).message)).not.toContain(KEY);
  expect(lines[1]).toEqual([`[t] ${KEY} ${SECRET_PLACEHOLDER}`]);
  spy.mockRestore();
});
