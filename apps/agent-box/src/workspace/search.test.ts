import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestWorkspace, type TestWorkspace } from "./testing";

let ws: TestWorkspace;
beforeEach(async () => {
  ws = await createTestWorkspace();
  await mkdir(join(ws.root, "src/sub"), { recursive: true });
  await writeFile(join(ws.root, "src/a.ts"), "export const alvo = 1;\nconst outra = 2;\n");
  await writeFile(join(ws.root, "src/sub/b.ts"), "// ALVO em maiuscula\n");
  await writeFile(join(ws.root, "notas.md"), "nada aqui\n");
});
afterEach(() => ws.cleanup());

describe("grep", () => {
  it("acha o padrao com arquivo e linha", async () => {
    expect(await ws.call("grep", { pattern: "alvo" })).toBe("src/a.ts:1: export const alvo = 1;");
  });

  it("ignoreCase, glob e contexto", async () => {
    const text = await ws.call("grep", { pattern: "alvo", ignoreCase: true, glob: "*.ts", context: 1 });

    expect(text).toContain("src/a.ts:1: export const alvo = 1;");
    expect(text).toContain("src/a.ts-2- const outra = 2;");
    expect(text).toContain("src/sub/b.ts:1: // ALVO em maiuscula");
    expect(text).not.toContain("notas.md");
  });

  it("literal trata o padrao como texto", async () => {
    await writeFile(join(ws.root, "re.txt"), "a.b\naxb\n");

    expect(await ws.call("grep", { pattern: "a.b", literal: true, path: "re.txt" })).toBe("re.txt:1: a.b");
  });

  it("sem resultado diz isso, e um regex invalido e erro", async () => {
    expect(await ws.call("grep", { pattern: "inexistente" })).toBe("No matches found");
    await expect(ws.call("grep", { pattern: "(" })).rejects.toThrow(/regex|parse|unclosed/i);
  });

  it("o limite de matches avisa", async () => {
    await writeFile(join(ws.root, "muitos.txt"), Array.from({ length: 20 }, () => "alvo").join("\n"));

    const text = await ws.call("grep", { pattern: "alvo", path: "muitos.txt", limit: 5 });

    expect(text.split("\n").filter((line) => line.startsWith("muitos.txt:"))).toHaveLength(5);
    expect(text).toContain("5 matches limit reached");
  });

  it("nao segue um symlink de dentro que aponta para fora", async () => {
    await writeFile(join(ws.outside, "x.txt"), "alvo fora\n");
    await symlink(ws.outside, join(ws.root, "saida"));

    expect(await ws.call("grep", { pattern: "alvo fora" })).toBe("No matches found");
  });
});

describe("find", () => {
  it("acha por glob, relativo a pasta buscada", async () => {
    expect((await ws.call("find", { pattern: "*.ts" })).split("\n").sort()).toEqual(["src/a.ts", "src/sub/b.ts"]);
    expect(await ws.call("find", { pattern: "*.ts", path: "src/sub" })).toBe("b.ts");
  });

  it("sem resultado diz isso", async () => {
    expect(await ws.call("find", { pattern: "*.rs" })).toBe("No files found matching pattern");
  });

  it("o limite avisa", async () => {
    const text = await ws.call("find", { pattern: "*.ts", limit: 1 });

    expect(text).toContain("1 results limit reached");
  });
});

describe("ls", () => {
  it("lista em ordem, com barra nas pastas", async () => {
    await writeFile(join(ws.root, ".oculto"), "");

    expect(await ws.call("ls", {})).toBe(".oculto\nnotas.md\nsrc/");
    expect(await ws.call("ls", { path: "src" })).toBe("a.ts\nsub/");
  });

  it("pasta vazia, arquivo e caminho que nao existe", async () => {
    await mkdir(join(ws.root, "vazia"));

    expect(await ws.call("ls", { path: "vazia" })).toBe("(empty directory)");
    await expect(ws.call("ls", { path: "notas.md" })).rejects.toThrow(/Not a directory/);
    await expect(ws.call("ls", { path: "nada" })).rejects.toThrow(/Path not found/);
  });

  it("o limite avisa", async () => {
    expect(await ws.call("ls", { limit: 1 })).toContain("1 entries limit reached");
  });
});
