import { expect, test } from "vitest";
import { isMarkdownFile, linkedFile } from "./file-links";

const PATHS = ["SKILL.md", "tests.md", "references/medidas.md", "references/com espaço.md", "scripts/run.sh"];

test("um link relativo acha o arquivo a partir da pasta de quem o cita", () => {
  expect(linkedFile(PATHS, "SKILL.md", "tests.md")).toBe("tests.md");
  expect(linkedFile(PATHS, "SKILL.md", "./references/medidas.md#porções")).toBe("references/medidas.md");
  expect(linkedFile(PATHS, "references/medidas.md", "../SKILL.md")).toBe("SKILL.md");
  expect(linkedFile(PATHS, "references/medidas.md", "com%20espa%C3%A7o.md")).toBe("references/com espaço.md");
  expect(linkedFile(PATHS, "SKILL.md", "scripts/run.sh")).toBe("scripts/run.sh");
});

test("o que não é um arquivo da lista não abre nada", () => {
  for (const href of ["", "#parte", "outro.md", "/SKILL.md", "../SKILL.md", "medidas.md", "%E0%A4%A.md", "https://exemplo.dev/SKILL.md"]) {
    expect(linkedFile(PATHS, "SKILL.md", href), href).toBeUndefined();
  }
});

test("só o markdown tem a vista formatada", () => {
  expect(["SKILL.md", "LEIA.MD", "a/b.markdown", "run.sh", "md", "notas.md.txt"].map(isMarkdownFile)).toEqual([true, true, true, false, false, false]);
});
