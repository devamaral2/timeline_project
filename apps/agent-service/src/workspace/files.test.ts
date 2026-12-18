import { mkdir, readFile, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestWorkspace, type TestWorkspace } from "./testing";

let ws: TestWorkspace;
beforeEach(async () => {
  ws = await createTestWorkspace();
});
afterEach(() => ws.cleanup());

const lines = (count: number) => Array.from({ length: count }, (_, i) => `linha ${i + 1}`).join("\n");

describe("read", () => {
  it("le um arquivo de texto", async () => {
    await writeFile(join(ws.root, "a.txt"), "um\ndois\n");

    expect(await ws.call("read", { path: "a.txt" })).toBe("um\ndois\n");
  });

  it("corta em 2.000 linhas e diz de onde continuar", async () => {
    await writeFile(join(ws.root, "grande.txt"), lines(2500));

    const text = await ws.call("read", { path: "grande.txt" });

    expect(text).toContain("linha 2000");
    expect(text).not.toContain("linha 2001");
    expect(text).toContain("[Showing lines 1-2000 of 2500. Use offset=2001 to continue.]");
  });

  it("offset e limit escolhem o trecho e avisam do resto", async () => {
    await writeFile(join(ws.root, "a.txt"), lines(10));

    const text = await ws.call("read", { path: "a.txt", offset: 3, limit: 2 });

    expect(text).toBe("linha 3\nlinha 4\n\n[6 more lines in file. Use offset=5 to continue.]");
  });

  it("offset alem do fim e erro", async () => {
    await writeFile(join(ws.root, "a.txt"), lines(3));

    await expect(ws.call("read", { path: "a.txt", offset: 50 })).rejects.toThrow(/beyond end of file \(3 lines total\)/);
  });

  it("uma pasta pede o ls, um binario nao e despejado, e o que nao existe diz o caminho", async () => {
    await mkdir(join(ws.root, "pasta"));
    await writeFile(join(ws.root, "bin.dat"), Buffer.from([0x89, 0x50, 0x00, 0x01, 0x02]));

    await expect(ws.call("read", { path: "pasta" })).rejects.toThrow(/is a directory.*ls/);
    await expect(ws.call("read", { path: "bin.dat" })).rejects.toThrow(/binary/);
    await expect(ws.call("read", { path: "nada.txt" })).rejects.toThrow(/nada\.txt/);
  });
});

describe("os caminhos fora de WORKSPACE_ROOT", () => {
  beforeEach(async () => {
    await writeFile(join(ws.outside, "secret.txt"), "segredo");
    await symlink(join(ws.outside, "secret.txt"), join(ws.root, "link.txt"));
  });

  it.each(["read", "edit", "write", "ls", "grep", "find"] as const)("%s recusa `..`, caminho absoluto e symlink", async (name) => {
    const args = (path: string): Record<string, unknown> =>
      name === "edit"
        ? { path, edits: [{ old_text: "segredo", new_text: "x" }] }
        : name === "write"
          ? { path, content: "x" }
          : name === "grep"
            ? { pattern: "segredo", path }
            : name === "find"
              ? { pattern: "*", path }
              : { path };

    for (const path of ["../outside/secret.txt", join(ws.outside, "secret.txt"), "link.txt", "/etc/passwd"]) {
      await expect(ws.call(name, args(path)), `${name} ${path}`).rejects.toThrow(/outside the workspace/);
    }
    expect(await readFile(join(ws.outside, "secret.txt"), "utf8")).toBe("segredo");
  });
});

describe("edit", () => {
  const file = () => join(ws.root, "src.ts");
  beforeEach(() => writeFile(file(), "const a = 1;\nconst b = 2;\n"));

  it("sem read antes falha dizendo para ler", async () => {
    await expect(ws.call("edit", { path: "src.ts", edits: [{ old_text: "a = 1", new_text: "a = 9" }] })).rejects.toThrow(
      /has not been read in this run.*Read it first with read\(\{"path":"src\.ts"\}\)/s,
    );
    expect(await readFile(file(), "utf8")).toBe("const a = 1;\nconst b = 2;\n");
  });

  it("depois do read, edita", async () => {
    await ws.call("read", { path: "src.ts" });

    expect(await ws.call("edit", { path: "src.ts", edits: [{ old_text: "a = 1", new_text: "a = 9" }] })).toContain("Edited src.ts: 1 replacement");
    expect(await readFile(file(), "utf8")).toBe("const a = 9;\nconst b = 2;\n");
  });

  it("um read parcial (offset/limit) conta", async () => {
    await ws.call("read", { path: "src.ts", offset: 1, limit: 1 });

    await ws.call("edit", { path: "src.ts", edits: [{ old_text: "a = 1", new_text: "a = 9" }] });
  });

  it("arquivo mudado no disco depois do read falha dizendo para ler de novo (e nada e gravado)", async () => {
    await ws.call("read", { path: "src.ts" });
    await writeFile(file(), "const a = 1;\nconst b = 3; // mudou fora\n");

    await expect(ws.call("edit", { path: "src.ts", edits: [{ old_text: "a = 1", new_text: "a = 9" }] })).rejects.toThrow(
      /changed on disk since it was last read.*Read it again/s,
    );
    expect(await readFile(file(), "utf8")).toBe("const a = 1;\nconst b = 3; // mudou fora\n");
  });

  it("mudar so a data do arquivo, com o mesmo conteudo, nao conta como mudanca", async () => {
    await ws.call("read", { path: "src.ts" });
    await utimes(file(), new Date(), new Date(Date.now() + 5000));

    await ws.call("edit", { path: "src.ts", edits: [{ old_text: "a = 1", new_text: "a = 9" }] });
  });

  it("a edicao feita pela propria tool nao exige um novo read: duas edicoes seguidas passam", async () => {
    await ws.call("read", { path: "src.ts" });
    await ws.call("edit", { path: "src.ts", edits: [{ old_text: "a = 1", new_text: "a = 9" }] });

    await ws.call("edit", { path: "src.ts", edits: [{ old_text: "b = 2", new_text: "b = 8" }] });

    expect(await readFile(file(), "utf8")).toBe("const a = 9;\nconst b = 8;\n");
  });

  it("old_text repetido falha com a contagem e nao grava", async () => {
    await writeFile(file(), "x = 1;\ny = 1;\n");
    await ws.call("read", { path: "src.ts" });

    await expect(ws.call("edit", { path: "src.ts", edits: [{ old_text: "= 1;", new_text: "= 2;" }] })).rejects.toThrow(/Found 2 occurrences of old_text in src\.ts/);
    expect(await readFile(file(), "utf8")).toBe("x = 1;\ny = 1;\n");
  });

  it("aceita old_text e new_text direto, sem a lista, e a lista como texto JSON", async () => {
    await ws.call("read", { path: "src.ts" });
    await ws.call("edit", { path: "src.ts", old_text: "a = 1", new_text: "a = 5" });
    await ws.call("edit", { path: "src.ts", edits: JSON.stringify([{ old_text: "b = 2", new_text: "b = 6" }]) });

    expect(await readFile(file(), "utf8")).toBe("const a = 5;\nconst b = 6;\n");
  });

  it("mantem o CRLF e o BOM do arquivo", async () => {
    await writeFile(file(), "﻿um\r\ndois\r\n");
    await ws.call("read", { path: "src.ts" });

    await ws.call("edit", { path: "src.ts", edits: [{ old_text: "dois", new_text: "2" }] });

    expect(await readFile(file(), "utf8")).toBe("﻿um\r\n2\r\n");
  });

  it("nao edita .git, .env nem node_modules", async () => {
    await mkdir(join(ws.root, ".git"));
    await writeFile(join(ws.root, ".git/config"), "x");
    await ws.call("read", { path: ".git/config" });

    await expect(ws.call("edit", { path: ".git/config", edits: [{ old_text: "x", new_text: "y" }] })).rejects.toThrow(/^Blocked edit on/);
  });

  it("recusa um arquivo que nao existe", async () => {
    await expect(ws.call("edit", { path: "nada.ts", edits: [{ old_text: "a", new_text: "b" }] })).rejects.toThrow(/nada\.ts/);
  });

  it("duas edicoes do mesmo arquivo em paralelo nao se atropelam (fila por arquivo)", async () => {
    await writeFile(file(), "a\nb\nc\n");
    await ws.call("read", { path: "src.ts" });

    await Promise.all([
      ws.call("edit", { path: "src.ts", edits: [{ old_text: "a", new_text: "A" }] }),
      ws.call("edit", { path: "src.ts", edits: [{ old_text: "c", new_text: "C" }] }),
    ]);

    expect(await readFile(file(), "utf8")).toBe("A\nb\nC\n");
  });
});

describe("write", () => {
  it("cria um arquivo novo, com as pastas, sem read antes", async () => {
    expect(await ws.call("write", { path: "novo/deep/a.txt", content: "oi" })).toContain("Wrote novo/deep/a.txt");
    expect(await readFile(join(ws.root, "novo/deep/a.txt"), "utf8")).toBe("oi");
  });

  it("sobrescrever um arquivo que existe sem ter lido falha", async () => {
    await writeFile(join(ws.root, "a.txt"), "antigo");

    await expect(ws.call("write", { path: "a.txt", content: "novo" })).rejects.toThrow(/has not been read in this run/);
    expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("antigo");
  });

  it("depois do read, sobrescreve; mudado no disco, falha", async () => {
    await writeFile(join(ws.root, "a.txt"), "antigo");
    await ws.call("read", { path: "a.txt" });
    await ws.call("write", { path: "a.txt", content: "novo" });
    await writeFile(join(ws.root, "a.txt"), "de outro");

    await expect(ws.call("write", { path: "a.txt", content: "mais novo" })).rejects.toThrow(/changed on disk/);
    expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("de outro");
  });

  it("um arquivo que a propria tool criou pode ser editado sem read", async () => {
    await ws.call("write", { path: "a.txt", content: "um dois" });

    await ws.call("edit", { path: "a.txt", edits: [{ old_text: "dois", new_text: "2" }] });

    expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("um 2");
  });
});
