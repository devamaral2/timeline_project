import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspacePaths, type WorkspacePaths } from "./paths";

let base: string;
let root: string;
let outside: string;
let paths: WorkspacePaths;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "ws-paths-")));
  root = join(base, "workspace");
  outside = join(base, "outside");
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(outside);
  await writeFile(join(outside, "secret.txt"), "secret");
  paths = await createWorkspacePaths({ root });
});
afterEach(() => rm(base, { recursive: true, force: true }));

describe("o confinamento a WORKSPACE_ROOT", () => {
  it("resolve caminho relativo e absoluto de dentro do workspace", async () => {
    expect(await paths.resolve("src/a.ts")).toBe(join(root, "src/a.ts"));
    expect(await paths.resolve(join(root, "src/a.ts"))).toBe(join(root, "src/a.ts"));
    expect(await paths.resolve(".")).toBe(root);
  });

  it("recusa `..` que sai do workspace, mesmo escondido no meio do caminho", async () => {
    await expect(paths.resolve("../outside/secret.txt")).rejects.toThrow(/outside the workspace/);
    await expect(paths.resolve("src/../../outside/secret.txt")).rejects.toThrow(/outside the workspace/);
  });

  it("aceita `..` que continua dentro do workspace", async () => {
    expect(await paths.resolve("src/../src/a.ts")).toBe(join(root, "src/a.ts"));
  });

  it("recusa caminho absoluto de fora", async () => {
    await expect(paths.resolve(join(outside, "secret.txt"))).rejects.toThrow(/outside the workspace/);
    await expect(paths.resolve("/etc/passwd")).rejects.toThrow(/outside the workspace/);
  });

  it("recusa um irmao que so compartilha o prefixo do nome (workspace-evil)", async () => {
    await mkdir(join(base, "workspace-evil"));
    await expect(paths.resolve(join(base, "workspace-evil/x"))).rejects.toThrow(/outside the workspace/);
  });

  it("recusa symlink de dentro que aponta para fora (arquivo e pasta)", async () => {
    await symlink(join(outside, "secret.txt"), join(root, "link.txt"));
    await symlink(outside, join(root, "dir-link"));

    await expect(paths.resolve("link.txt")).rejects.toThrow(/outside the workspace/);
    await expect(paths.resolve("dir-link/secret.txt")).rejects.toThrow(/outside the workspace/);
    // Arquivo novo dentro de uma pasta que e symlink para fora: tambem recusado.
    await expect(paths.resolve("dir-link/novo.txt")).rejects.toThrow(/outside the workspace/);
  });

  it("recusa symlink pendurado que apontaria a escrita para fora", async () => {
    await symlink(join(outside, "ainda-nao-existe.txt"), join(root, "dangling.txt"));

    await expect(paths.resolve("dangling.txt")).rejects.toThrow(/outside the workspace/);
  });

  it("aceita symlink que fica dentro do workspace", async () => {
    await writeFile(join(root, "src/a.ts"), "x");
    await symlink(join(root, "src"), join(root, "atalho"));

    expect(await paths.resolve("atalho/a.ts")).toBe(join(root, "src/a.ts"));
  });

  it("aceita um caminho que ainda nao existe, dentro do workspace", async () => {
    expect(await paths.resolve("src/novo/deep/arquivo.ts")).toBe(join(root, "src/novo/deep/arquivo.ts"));
  });

  it("o diretorio de trabalho padrao e a raiz; um cwd de dentro resolve os relativos a partir dele", async () => {
    const inner = await createWorkspacePaths({ root, cwd: "src" });

    expect(inner.cwd).toBe(join(root, "src"));
    expect(await inner.resolve("a.ts")).toBe(join(root, "src/a.ts"));
    expect(await inner.resolve(join(root, "x"))).toBe(join(root, "x"));
  });

  it("recusa um cwd de fora da raiz na criacao", async () => {
    await expect(createWorkspacePaths({ root, cwd: outside })).rejects.toThrow(/outside the workspace/);
  });

  it("a pasta de saidas longas (spill) e legivel, mas nunca gravavel", async () => {
    const spill = join(base, "spill");
    await mkdir(spill);
    const withSpill = await createWorkspacePaths({ root, readOnlyRoots: [spill] });

    expect(await withSpill.resolve(join(spill, "out.log"), "read")).toBe(join(spill, "out.log"));
    await expect(withSpill.resolve(join(spill, "out.log"), "write")).rejects.toThrow(/outside the workspace/);
    await expect(withSpill.resolve(join(outside, "secret.txt"), "read")).rejects.toThrow(/outside the workspace/);
  });

  it("a raiz tem de existir e ser uma pasta", async () => {
    await expect(createWorkspacePaths({ root: join(base, "nada") })).rejects.toThrow(/WORKSPACE_ROOT/);
    await expect(createWorkspacePaths({ root: join(outside, "secret.txt") })).rejects.toThrow(/WORKSPACE_ROOT/);
  });
});
