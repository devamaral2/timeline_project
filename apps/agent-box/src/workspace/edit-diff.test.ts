import { describe, expect, it } from "vitest";
import { applyEditsToNormalizedContent, applyReplacementsToOriginal, normalizeToLF, splitBom } from "./edit-diff";

const apply = (content: string, edits: { oldText: string; newText: string }[], path = "a.ts") =>
  applyEditsToNormalizedContent(normalizeToLF(content), edits, path);

describe("a edicao por texto exato", () => {
  it("troca um trecho unico", () => {
    expect(apply("um\ndois\ntres\n", [{ oldText: "dois", newText: "2" }]).newContent).toBe("um\n2\ntres\n");
  });

  it("varias edicoes disjuntas, todas casadas contra o original", () => {
    const { newContent } = apply("a\nb\nc\n", [
      { oldText: "c", newText: "C" },
      { oldText: "a", newText: "A" },
    ]);

    expect(newContent).toBe("A\nb\nC\n");
  });

  it("old_text repetido falha dizendo quantas ocorrencias achou e o que fazer", () => {
    expect(() => apply("x = 1;\ny = 1;\n", [{ oldText: "= 1;", newText: "= 2;" }], "src/a.ts")).toThrow(
      /Found 2 occurrences of old_text in src\/a\.ts.*more surrounding context/s,
    );
  });

  it("texto que nao existe falha dizendo para ler o arquivo de novo", () => {
    expect(() => apply("abc", [{ oldText: "zzz", newText: "y" }], "a.ts")).toThrow(/Could not find old_text in a\.ts.*read the file again/s);
  });

  it("indica qual edicao falhou quando ha varias", () => {
    expect(() =>
      apply("a\nb\n", [
        { oldText: "a", newText: "A" },
        { oldText: "nao", newText: "x" },
      ]),
    ).toThrow(/edits\[1\]/);
  });

  it("old_text vazio e recusado", () => {
    expect(() => apply("abc", [{ oldText: "", newText: "x" }])).toThrow(/must not be empty/);
  });

  it("edicoes que se sobrepoem sao recusadas", () => {
    expect(() =>
      apply("abcdef", [
        { oldText: "abcd", newText: "1" },
        { oldText: "cdef", newText: "2" },
      ]),
    ).toThrow(/overlap/);
  });

  it("uma troca que nao muda nada e recusada", () => {
    expect(() => apply("abc", [{ oldText: "b", newText: "b" }])).toThrow(/No changes made/);
  });

  it("busca tolerante: aspas tipograficas, travessao e espaco no fim da linha casam com o ASCII, e o resto do arquivo fica como estava", () => {
    const { newContent } = apply("const s = “oi”;   \nconst t = 1 – 2;\n", [{ oldText: 'const s = "oi";', newText: 'const s = "tchau";' }]);

    // A segunda linha nao e tocada: fica com o travessao original.
    expect(newContent).toBe('const s = "tchau";\nconst t = 1 – 2;\n');
  });

  it("busca tolerante: as linhas que a edicao nao toca mantem o texto original", () => {
    const original = "linha ‘um’  \nalvo\nlinha “tres”\n";
    const { newContent } = apply(original, [{ oldText: "alvo", newText: "ALVO" }]);

    expect(newContent).toBe("linha ‘um’  \nALVO\nlinha “tres”\n");
  });

  it("a ocorrencia repetida so aparece depois de normalizar: tambem conta", () => {
    expect(() => apply("a “x”\na \"x\"\n", [{ oldText: 'a "x"', newText: "b" }])).toThrow(/Found 2 occurrences/);
  });

  it("preserva o fim de linha CRLF do arquivo", () => {
    const original = "um\r\ndois\r\ntres\r\n";
    const normalized = normalizeToLF(original);
    const { replacements } = applyEditsToNormalizedContent(normalized, [{ oldText: "dois", newText: "2\nmais" }], "a.ts");

    expect(applyReplacementsToOriginal(original, replacements)).toBe("um\r\n2\r\nmais\r\ntres\r\n");
  });

  it("separa o BOM do texto", () => {
    expect(splitBom("﻿abc")).toEqual({ bom: "﻿", text: "abc" });
    expect(splitBom("abc")).toEqual({ bom: "", text: "abc" });
  });
});
