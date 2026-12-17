import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead, truncateLine, truncateTail } from "./truncate";

const lines = (count: number, make = (n: number) => `linha ${n}`) => Array.from({ length: count }, (_, i) => make(i + 1)).join("\n");

describe("o corte da saida (2.000 linhas / 50 KB)", () => {
  it("os limites sao os do TDD", () => {
    expect(DEFAULT_MAX_LINES).toBe(2000);
    expect(DEFAULT_MAX_BYTES).toBe(50 * 1024);
  });

  it("nao corta o que cabe", () => {
    const result = truncateHead(lines(10));

    expect(result.truncated).toBe(false);
    expect(result.content).toBe(lines(10));
  });

  it("head: acima de 2.000 linhas guarda o comeco, por linhas inteiras", () => {
    const result = truncateHead(lines(2500));

    expect(result).toMatchObject({ truncated: true, truncatedBy: "lines", totalLines: 2500, outputLines: 2000 });
    expect(result.content.split("\n")[0]).toBe("linha 1");
    expect(result.content.split("\n").at(-1)).toBe("linha 2000");
  });

  it("head: acima de 50 KB corta por bytes, sem partir uma linha", () => {
    const result = truncateHead(lines(200, () => "x".repeat(1000)));

    expect(result).toMatchObject({ truncated: true, truncatedBy: "bytes" });
    expect(result.outputBytes).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
    expect(result.content.split("\n").every((line) => line.length === 1000)).toBe(true);
  });

  it("head: uma primeira linha maior que o limite devolve vazio e avisa", () => {
    const result = truncateHead("y".repeat(DEFAULT_MAX_BYTES + 1));

    expect(result).toMatchObject({ truncated: true, content: "", firstLineExceedsLimit: true });
  });

  it("tail: guarda o fim, onde ficam o erro e o resultado de um comando", () => {
    const result = truncateTail(lines(2500));

    expect(result).toMatchObject({ truncated: true, truncatedBy: "lines", outputLines: 2000 });
    expect(result.content.split("\n")[0]).toBe("linha 501");
    expect(result.content.split("\n").at(-1)).toBe("linha 2500");
  });

  it("tail: uma unica linha enorme guarda o fim dela, sem partir um caractere de varios bytes", () => {
    const result = truncateTail("é".repeat(DEFAULT_MAX_BYTES));

    expect(result.lastLinePartial).toBe(true);
    expect(Buffer.byteLength(result.content)).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
    expect(result.content).not.toContain("�");
  });

  it("corta uma linha de grep em 500 caracteres e diz", () => {
    expect(truncateLine("a".repeat(600))).toEqual({ text: `${"a".repeat(500)}... [truncated]`, wasTruncated: true });
    expect(truncateLine("curta")).toEqual({ text: "curta", wasTruncated: false });
  });

  it("formata tamanhos", () => {
    expect([formatSize(10), formatSize(2048), formatSize(3 * 1024 * 1024)]).toEqual(["10B", "2.0KB", "3.0MB"]);
  });
});
