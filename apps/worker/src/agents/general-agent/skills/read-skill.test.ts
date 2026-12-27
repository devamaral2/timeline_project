import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_SKILL_FILE_BYTES } from "@repo/domain";
import { readInstalledFile, readSkillFile } from "./read-skill";
import { type AppSkill, loadSkillCatalog } from "./skills";

let root: string;
let outside: string;
let cafe: AppSkill;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "skills-"));
  outside = await mkdtemp(join(tmpdir(), "outside-"));
  await mkdir(join(root, "cafe", "references"), { recursive: true });
  await writeFile(join(root, "cafe", "SKILL.md"), "---\nname: cafe\ndescription: Como fazer cafe.\n---\n\n# Cafe\n\nMoa e coa.\n");
  await writeFile(join(root, "cafe", "references", "graos.md"), "Graos arabica.");
  await writeFile(join(root, "segredo.md"), "SEGREDO DE OUTRA SKILL");
  await writeFile(join(outside, "passwd"), "SEGREDO FORA DA PASTA");
  cafe = loadSkillCatalog(root).get("cafe") as AppSkill;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

describe("read_skill: o que a skill entrega", () => {
  it("sem caminho, o corpo do SKILL.md sem o frontmatter", async () => {
    expect(await readSkillFile(cafe)).toBe("# Cafe\n\nMoa e coa.\n");
  });

  it("com caminho, o arquivo de apoio da pasta da skill", async () => {
    expect(await readSkillFile(cafe, "references/graos.md")).toBe("Graos arabica.");
    expect(await readSkillFile(cafe, "./references/graos.md")).toBe("Graos arabica.");
  });

  it("um arquivo que nao existe diz qual, sem listar nada de fora", async () => {
    await expect(readSkillFile(cafe, "references/nada.md")).rejects.toThrow(/references\/nada\.md.*not found|not found.*references\/nada\.md/);
  });

  it("uma pasta nao e um arquivo", async () => {
    await expect(readSkillFile(cafe, "references")).rejects.toThrow(/not a file/);
  });

  it("um arquivo grande demais e recusado, dizendo o limite", async () => {
    await writeFile(join(cafe.dir, "references", "gigante.md"), "x".repeat(MAX_SKILL_FILE_BYTES + 1));
    await expect(readSkillFile(cafe, "references/gigante.md")).rejects.toThrow(String(MAX_SKILL_FILE_BYTES));
  });
});

describe("read_skill: o confinamento a pasta da skill", () => {
  it.each([
    ["..", "../segredo.md"],
    [".. no meio", "references/../../segredo.md"],
    [".. so", ".."],
    ["..\\ (separador do Windows)", "..\\segredo.md"],
    ["caminho absoluto", "/etc/passwd"],
    ["caminho absoluto de volta a propria skill", "/var/tmp/skills/cafe/SKILL.md"],
    ["byte nulo", "references/graos.md\0.png"],
  ])("recusa %s", async (_caso, path) => {
    await expect(readSkillFile(cafe, path)).rejects.toThrow(/outside the skill folder|invalid/i);
  });

  it("recusa um link para arquivo de fora", async () => {
    await symlink(join(outside, "passwd"), join(cafe.dir, "references", "atalho.md"));

    await expect(readSkillFile(cafe, "references/atalho.md")).rejects.toThrow(/symlink/);
  });

  it("recusa um link para um arquivo de dentro da pasta (nenhum link e seguido)", async () => {
    await symlink(join(cafe.dir, "references", "graos.md"), join(cafe.dir, "atalho-interno.md"));

    await expect(readSkillFile(cafe, "atalho-interno.md")).rejects.toThrow(/symlink/);
  });

  it("recusa passar por uma pasta que e link", async () => {
    await mkdir(join(outside, "pasta"));
    await writeFile(join(outside, "pasta", "x.md"), "x");
    await symlink(join(outside, "pasta"), join(cafe.dir, "atalho"));

    await expect(readSkillFile(cafe, "atalho/x.md")).rejects.toThrow(/symlink/);
  });

  it("recusa um SKILL.md que virou link depois do carregamento", async () => {
    await rm(join(cafe.dir, "SKILL.md"));
    await symlink(join(outside, "passwd"), join(cafe.dir, "SKILL.md"));

    await expect(readSkillFile(cafe)).rejects.toThrow(/symlink/);
  });

  it("a pasta da skill pode estar atras de um link (um volume montado): o que vale e o que ha dentro dela", async () => {
    const link = join(root, "montada");
    await symlink(root, link);
    const mounted = { ...cafe, dir: join(link, "cafe") };

    expect(await readSkillFile(mounted, "references/graos.md")).toBe("Graos arabica.");
  });
});

describe("read_skill: a skill instalada", () => {
  const skill = { name: "cafe", files: { "SKILL.md": "---\nname: cafe\ndescription: x\n---\n\nMoa e coa.\n", "references/graos.md": "Graos arabica." } };

  it("devolve o corpo, o SKILL.md inteiro pelo nome e o arquivo de apoio", () => {
    expect(readInstalledFile(skill)).toBe("Moa e coa.\n");
    expect(readInstalledFile(skill, "SKILL.md")).toBe(skill.files["SKILL.md"]);
    expect(readInstalledFile(skill, "./references/graos.md")).toBe("Graos arabica.");
  });

  it.each([["../segredo.md"], ["/etc/passwd"], ["references/../../x"], ["__proto__"], ["constructor"], ["references"]])("recusa %s", (path) => {
    expect(() => readInstalledFile(skill, path)).toThrow(/outside the skill folder|not found/);
  });
});
