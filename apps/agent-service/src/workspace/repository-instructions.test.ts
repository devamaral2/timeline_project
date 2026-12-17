import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspacePaths } from "./paths";
import { loadRepositoryInstructions, REPOSITORY_INSTRUCTIONS_MAX_BYTES } from "./repository-instructions";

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
