import { describe, expect, it } from "vitest";
import { answerText, splitAnswer } from "./answer";

const PROGRAM = 'root = Panel([a])\na = Text("oi")';

describe("splitAnswer", () => {
  it("uma resposta so de texto e um pedaco so, igual ao original", () => {
    expect(splitAnswer("Oi.\n\n- um\n- dois")).toEqual([{ kind: "text", source: "Oi.\n\n- um\n- dois", closed: true }]);
  });

  it("separa o texto de antes, a tela e o texto de depois", () => {
    expect(splitAnswer(`Antes.\n\n\`\`\`openui-lang\n${PROGRAM}\n\`\`\`\n\nDepois.`)).toEqual([
      { kind: "text", source: "Antes.", closed: true },
      { kind: "ui", source: PROGRAM, closed: true },
      { kind: "text", source: "Depois.", closed: true },
    ]);
  });

  it("um bloco que ainda nao fechou e uma tela em andamento", () => {
    expect(splitAnswer("Veja:\n```openui\nroot = Panel([a")).toEqual([
      { kind: "text", source: "Veja:", closed: true },
      { kind: "ui", source: "root = Panel([a", closed: false },
    ]);
  });

  it("outro bloco de codigo continua no texto, mesmo citando a cerca", () => {
    const code = "````md\n```openui-lang\nroot = Panel([])\n```\n````";
    expect(splitAnswer(code)).toEqual([{ kind: "text", source: code, closed: true }]);
  });

  it("answerText devolve so o texto", () => {
    expect(answerText(`Antes.\n\`\`\`openui-lang\n${PROGRAM}\n\`\`\`\nDepois.`)).toBe("Antes.\n\nDepois.");
    expect(answerText(`\`\`\`openui-lang\n${PROGRAM}\n\`\`\``)).toBe("");
  });
});
