import { expect, test } from "vitest";
import { compactionLine, formatTokenCount } from "./compaction";

test("os tokens saem em milhares com uma casa so abaixo de 10 mil", () => {
  expect(formatTokenCount(850)).toBe("850");
  expect(formatTokenCount(1000)).toBe("1 mil");
  expect(formatTokenCount(1500)).toBe("1,5 mil");
  expect(formatTokenCount(9_960)).toBe("10 mil");
  expect(formatTokenCount(24_000)).toBe("24 mil");
  expect(formatTokenCount(120_400)).toBe("120 mil");
});

test("a linha do Processo diz de quanto para quanto o contexto ficou", () => {
  expect(compactionLine(120_000, 24_000)).toBe("Contexto resumido (120 mil → 24 mil tokens)");
  expect(compactionLine(18_000, 900)).toBe("Contexto resumido (18 mil → 900 tokens)");
});
