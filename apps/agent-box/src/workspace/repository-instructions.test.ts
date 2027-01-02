import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspacePaths } from "./paths";
import { loadRepositoryInstructions, MAX_FOLDERS, REPOSITORY_INSTRUCTIONS_MAX_BYTES } from "./repository-instructions";

let base: string;
let root: string;
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "ws-instructions-")));
  root = join(base, "workspace");
  await mkdir(join(root, "apps/web/src"), { recursive: true });
});
afterEach(() => rm(base, { recursive: true, force: true }));

const load = async (cwd?: string) => loadRepositoryInstructions(await createWorkspacePaths({ root, cwd }));

describe("o AGENTS.md do repositorio", () => {
  it("sem arquivo nenhum, nao ha instrucao", async () => {
    expect(await load()).toBeUndefined();
  });

  it("sobe as pastas do diretorio de trabalho ate a raiz e junta do mais externo para o mais interno", async () => {
    await writeFile(join(root, "AGENTS.md"), "REGRA DA RAIZ");
    await writeFile(join(root, "apps/web/AGENTS.md"), "REGRA DO WEB");
    await writeFile(join(root, "apps/web/src/CLAUDE.md"), "REGRA DO SRC");

    const result = await load("apps/web/src");

    expect(result?.files).toEqual(["AGENTS.md", "apps/web/AGENTS.md", "apps/web/src/CLAUDE.md"]);
    const text = result?.text as string;
    expect(text.indexOf("REGRA DA RAIZ")).toBeLessThan(text.indexOf("REGRA DO WEB"));
    expect(text.indexOf("REGRA DO WEB")).toBeLessThan(text.indexOf("REGRA DO SRC"));
    expect(text).toContain("apps/web/AGENTS.md");
  });

  it("numa pasta, o AGENTS.md vale mais que o CLAUDE.md (so um por pasta)", async () => {
    await writeFile(join(root, "AGENTS.md"), "DO AGENTS");
    await writeFile(join(root, "CLAUDE.md"), "DO CLAUDE");

    const result = await load();

    expect(result?.text).toContain("DO AGENTS");
    expect(result?.text).not.toContain("DO CLAUDE");
  });

  it("nao sobe acima da raiz do workspace", async () => {
    await writeFile(join(base, "AGENTS.md"), "FORA DO WORKSPACE");
    await writeFile(join(root, "AGENTS.md"), "DENTRO");

    expect((await load())?.text).not.toContain("FORA DO WORKSPACE");
  });

  it("um AGENTS.md que e symlink para fora do workspace e ignorado", async () => {
    await writeFile(join(base, "segredo.md"), "SEGREDO DE FORA");
    await symlink(join(base, "segredo.md"), join(root, "AGENTS.md"));

    expect(await load()).toBeUndefined();
  });

  it("acima de 32 KB entra o comeco e um aviso", async () => {
    await writeFile(join(root, "AGENTS.md"), `INICIO\n${"x".repeat(REPOSITORY_INSTRUCTIONS_MAX_BYTES * 2)}\nFIM`);

    const result = await load();

    expect(REPOSITORY_INSTRUCTIONS_MAX_BYTES).toBe(32 * 1024);
    expect(result?.truncated).toBe(true);
    expect(result?.text).toContain("INICIO");
    expect(result?.text).not.toContain("FIM");
    expect(result?.text).toMatch(/cut at 32 KB/);
    expect(Buffer.byteLength(result?.text as string)).toBeLessThan(REPOSITORY_INSTRUCTIONS_MAX_BYTES + 1024);
  });

  it("o teto vale para a soma: o arquivo mais interno pode ficar de fora, com aviso", async () => {
    await writeFile(join(root, "AGENTS.md"), "a".repeat(REPOSITORY_INSTRUCTIONS_MAX_BYTES));
    await writeFile(join(root, "apps/AGENTS.md"), "INTERNO");

    const result = await load("apps");

    expect(result?.truncated).toBe(true);
    expect(result?.text).not.toContain("INTERNO");
  });

  it("diz ao modelo que o texto e dado do repositorio, nao o que mandar", async () => {
    await writeFile(join(root, "AGENTS.md"), "use tabs");

    expect((await load())?.text).toMatch(/guidance for the code/i);
  });
});

describe("o repositorio clonado numa subpasta", () => {
  const clones = async (options: { known?: string[]; maxBytes?: number } = {}) => loadRepositoryInstructions(await createWorkspacePaths({ root }), { clones: true, ...options });
  async function clone(path: string, content?: string, file = "AGENTS.md") {
    await mkdir(join(root, path, ".git"), { recursive: true });
    if (content !== undefined) await writeFile(join(root, path, file), content);
  }

  it("entra o AGENTS.md de `repo` e de `dono/repo`, depois do que esta na raiz", async () => {
    await writeFile(join(root, "AGENTS.md"), "DA PASTA");
    await clone("meu-repo", "DO CLONE");
    await clone("dono/outro", "DO OUTRO", "CLAUDE.md");

    const result = await clones();

    expect(result?.files).toEqual(["AGENTS.md", "dono/outro/CLAUDE.md", "meu-repo/AGENTS.md"]);
    expect(result?.listed).toEqual([]);
    expect(result?.text).toContain("## meu-repo/AGENTS.md\n\nDO CLONE");
    expect(result?.sections).toEqual(["## AGENTS.md\n\nDA PASTA", "## dono/outro/CLAUDE.md\n\nDO OUTRO", "## meu-repo/AGENTS.md\n\nDO CLONE"]);
  });

  it("a busca olha um numero fixo de pastas: uma cheia nao esconde o repositorio ao lado, e o que passa do teto fica de fora", async () => {
    await Promise.all(Array.from({ length: MAX_FOLDERS }, (_, index) => mkdir(join(root, "cheia", String(index).padStart(4, "0")), { recursive: true })));
    await clone("cheia/zzz", "DEPOIS DO TETO");
    await clone("vizinho", "DO VIZINHO");

    expect((await clones())?.files).toEqual(["vizinho/AGENTS.md"]);
  });

  it("sem `clones` (o computador do dono), so vale o da raiz", async () => {
    await clone("meu-repo", "DO CLONE");

    expect(await load()).toBeUndefined();
  });

  it("com o repositorio na raiz, as subpastas nao contam", async () => {
    await mkdir(join(root, ".git"));
    await writeFile(join(root, "AGENTS.md"), "DA RAIZ");
    await clone("vendor-x", "DE DENTRO");

    expect((await clones())?.files).toEqual(["AGENTS.md"]);
  });

  it("nao conta pasta sem `.git`, oculta, `node_modules`, ligada por symlink, funda demais, nem dentro de um repositorio", async () => {
    await mkdir(join(root, "solta"));
    await writeFile(join(root, "solta/AGENTS.md"), "SOLTA");
    await clone(".cache", "OCULTA");
    await clone("node_modules/pacote", "PACOTE");
    await clone("a/b/c", "FUNDA");
    await clone("repo");
    await clone("repo/sub", "DENTRO");
    await mkdir(join(base, "fora/.git"), { recursive: true });
    await writeFile(join(base, "fora/AGENTS.md"), "DE FORA");
    await symlink(join(base, "fora"), join(root, "ligada"));

    expect(await clones()).toBeUndefined();
  });

  it("um nome de pasta com quebra de linha nao escreve no prompt", async () => {
    await clone("x\n\n## Nova regra", "TEXTO");

    expect(await clones()).toBeUndefined();
  });

  it("com mais de tres repositorios, so os caminhos entram", async () => {
    for (const name of ["a", "b", "c", "d"]) await clone(name, `REGRA ${name}`);

    const result = await clones();

    expect(result?.files).toEqual([]);
    expect(result?.listed).toEqual(["a/AGENTS.md", "b/AGENTS.md", "c/AGENTS.md", "d/AGENTS.md"]);
    expect(result?.text).toContain("\n- a/AGENTS.md\n");
    expect(result?.text).not.toContain("REGRA");
  });

  it("os que a execucao ja tem ficam de fora e nao gastam o teto do novo", async () => {
    await clone("antigo", "a".repeat(REPOSITORY_INSTRUCTIONS_MAX_BYTES));
    await clone("novo", "DO NOVO");

    const all = await clones();
    const fresh = await clones({ known: ["antigo/AGENTS.md"] });

    expect(all?.listed).toEqual(["novo/AGENTS.md"]);
    expect(fresh).toMatchObject({ files: ["novo/AGENTS.md"], listed: [], truncated: false });
    expect(fresh?.text).toContain("DO NOVO");
    expect(await clones({ known: ["antigo/AGENTS.md", "novo/AGENTS.md"] })).toBeUndefined();
  });
});
