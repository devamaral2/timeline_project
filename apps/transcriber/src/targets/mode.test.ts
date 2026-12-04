import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { modeFilePath, parseMode, readMode, writeMode } from "./mode";

describe("modo do transcritor", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "transcriber-mode-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    ["production", "production"],
    ["Produção\n", "production"],
    ["worktrees", "local"],
    ["ambos", "both"],
    ["both", "both"],
  ])("entende %j", (raw, mode) => {
    expect(parseMode(raw)).toBe(mode);
  });

  it("recusa o que não é um modo", () => {
    expect(parseMode("tudo-menos-isso")).toBeNull();
    expect(parseMode("")).toBeNull();
  });

  it("não aceita nomes herdados de Object como se fossem apelidos", () => {
    for (const raw of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(parseMode(raw)).toBeNull();
  });

  it("sem arquivo, ou com ele vazio, vale `both`", async () => {
    expect(await readMode(join(dir, "nao-existe"))).toEqual({ mode: "both", invalid: null });
    await writeFile(join(dir, "vazio"), "\n");
    expect(await readMode(join(dir, "vazio"))).toEqual({ mode: "both", invalid: null });
  });

  it("um arquivo com lixo vale `both` e devolve o que leu", async () => {
    await writeFile(join(dir, "mode"), "banana\n");
    expect(await readMode(join(dir, "mode"))).toEqual({ mode: "both", invalid: "banana" });
  });

  it("grava, cria a pasta e lê de volta, com permissão 600", async () => {
    const file = join(dir, "novo", "braid-transcriber", "mode");
    await writeMode(file, "local");
    expect(await readFile(file, "utf8")).toBe("local\n");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await readMode(file)).mode).toBe("local");
  });

  it("o arquivo fica em ~/.config/braid-transcriber/mode, salvo variável", () => {
    expect(modeFilePath({ HOME: "/home/x" })).toBe("/home/x/.config/braid-transcriber/mode");
    expect(modeFilePath({ HOME: "/home/x", XDG_CONFIG_HOME: "/cfg" })).toBe("/cfg/braid-transcriber/mode");
    expect(modeFilePath({ HOME: "/home/x", TRANSCRIBER_MODE_FILE: "/m" })).toBe("/m");
  });
});
