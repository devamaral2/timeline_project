import { expect, test } from "vitest";
import { splitFrontmatter } from "./file-text";

test("o cabeçalho vira o sumário e o resto é o corpo", () => {
  const { summary, body } = splitFrontmatter("---\nname: tdd\nallowed-tools:\n  - Bash\n\n---\n# TDD\n");
  expect(summary).toEqual([
    { key: "name", value: "tdd", line: "name: tdd" },
    { key: "allowed-tools", value: null, line: "allowed-tools:" },
    { key: null, value: null, line: "  - Bash" },
  ]);
  expect(body).toBe("# TDD\n");
});

test("sem cabeçalho, ou com ele aberto, o texto todo é o corpo", () => {
  for (const text of ["# TDD", "---\nname: tdd\n# TDD", "", "texto\n---\nname: x\n---\n"]) {
    expect(splitFrontmatter(text)).toEqual({ summary: [], body: text });
  }
});

test("as aspas do YAML em volta do valor não aparecem, e as do texto ficam", () => {
  const values = (lines: string[]) => splitFrontmatter(`---\n${lines.join("\n")}\n---\n`).summary.map(({ value }) => value);
  expect(values(['d: "peça \\"revise\\" e a\\\\b"', "d: 'it''s'", 'd: "a" e "b"', "d: 'a' e 'b'", 'd: "aberta', 'd: ""'])).toEqual([
    'peça "revise" e a\\b', "it's", '"a" e "b"', "'a' e 'b'", '"aberta', "",
  ]);
});
