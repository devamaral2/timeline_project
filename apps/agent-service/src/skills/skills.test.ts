import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSkillCatalog } from "./skills";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "skills-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function skill(name: string, frontmatter: string, body = "Corpo da skill.\n", extra: Record<string, string> = {}): Promise<void> {
  await mkdir(join(dir, name), { recursive: true });
  await writeFile(join(dir, name, "SKILL.md"), `---\n${frontmatter}\n---\n\n${body}`);
  for (const [path, text] of Object.entries(extra)) {
    await mkdir(join(dir, name, path, ".."), { recursive: true });
    await writeFile(join(dir, name, path), text);
  }
}

describe("o catalogo de skills do servico", () => {
  it("le name e description do frontmatter de cada skills/<nome>/SKILL.md, em ordem de nome", async () => {
    await skill("zeta", "name: zeta\ndescription: A ultima.");
    await skill("alfa", 'name: alfa\ndescription: "Com aspas: e dois pontos."');

    const catalog = loadSkillCatalog(dir);

    expect(catalog.list().map((entry) => [entry.name, entry.description])).toEqual([
      ["alfa", "Com aspas: e dois pontos."],
      ["zeta", "A ultima."],
    ]);
    expect(catalog.get("alfa")?.dir).toBe(join(dir, "alfa"));
    expect(catalog.get("nao-existe")).toBeUndefined();
  });

  it("uma skill sem scripts/ nao tem scripts; com a pasta, tem", async () => {
    await skill("leve", "name: leve\ndescription: Sem codigo.", "x", { "references/a.md": "a" });
    await skill("pesada", "name: pesada\ndescription: Com codigo.", "x", { "scripts/run.sh": "echo oi" });

    const catalog = loadSkillCatalog(dir);

    expect(catalog.get("leve")?.hasScripts).toBe(false);
    expect(catalog.get("pesada")?.hasScripts).toBe(true);
  });

  it.each([
    ["sem description", "name: a\n", /description/],
    ["description vazia", "name: a\ndescription:   ", /description/],
    ["sem name", "description: x", /name/],
    ["name diferente da pasta", "name: b\ndescription: x", /"b".*"a"|"a".*"b"/],
    ["name com maiuscula", "name: A\ndescription: x", /lowercase/],
    ["name com hifens duplos", "name: a--b\ndescription: x", /consecutive/],
  ])("recusa uma skill %s, dizendo qual arquivo e o que falta", async (_caso, frontmatter, reason) => {
    await skill("a", frontmatter);

    expect(() => loadSkillCatalog(dir)).toThrow(reason);
    expect(() => loadSkillCatalog(dir)).toThrow(join(dir, "a", "SKILL.md"));
  });

  it("recusa um SKILL.md sem frontmatter", async () => {
    await mkdir(join(dir, "a"));
    await writeFile(join(dir, "a", "SKILL.md"), "so texto");

    expect(() => loadSkillCatalog(dir)).toThrow(/frontmatter/);
  });

  it("ignora pasta sem SKILL.md e arquivos soltos, e nao segue pasta que e link", async () => {
    await skill("boa", "name: boa\ndescription: x");
    await mkdir(join(dir, "vazia"));
    await writeFile(join(dir, "solto.md"), "x");
    const outside = await mkdtemp(join(tmpdir(), "outside-"));
    try {
      await mkdir(join(outside, "fora"));
      await writeFile(join(outside, "fora", "SKILL.md"), "---\nname: fora\ndescription: x\n---\n");
      await symlink(join(outside, "fora"), join(dir, "fora"));

      expect(loadSkillCatalog(dir).list().map((entry) => entry.name)).toEqual(["boa"]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("uma pasta que nao existe e um erro que diz qual (sem skills o papel nao tem o que listar)", () => {
    expect(() => loadSkillCatalog(join(dir, "nao-existe"))).toThrow(join(dir, "nao-existe"));
  });
});
