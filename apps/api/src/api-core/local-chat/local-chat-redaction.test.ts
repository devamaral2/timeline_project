import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { redactSecrets } from "./local-chat-redaction";

/**
 * Os casos que a API e o desktop (`apps/desktop/src/redaction.cpp`) leem do mesmo arquivo: as duas redacoes sao a mesma
 * (ADR 0032, item 10). Os textos vem em pedacos para nenhum parecer um segredo de verdade no repositorio.
 */
const cases = JSON.parse(
  readFileSync(join(__dirname, "../../../../../packages/contracts/src/tasks/local-chat-redaction.vectors.json"), "utf8"),
) as { input: string[]; expected: string[] }[];

describe("redactSecrets", () => {
  test.each(cases.map((item) => [item.input.join(""), item.expected.join("")]))("%j", (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });
});
