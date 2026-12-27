import { MAX_INSTALLED_SKILLS } from "@repo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PersonSkillWithFiles } from "../../skills/person-skill-store";
import { installPersonSkill, removePersonSkill } from "../../skills/person-skills";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing";
import { SqlitePersonSkillStore } from "../skills/sqlite-person-skill.store";

let ctx: SqliteTestContext;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
});

afterAll(async () => {
  await ctx.stop();
});

const store = () => new SqlitePersonSkillStore(ctx.database);
const skill = (name: string, changes: Partial<PersonSkillWithFiles> = {}): Omit<PersonSkillWithFiles, "id"> => ({
  name, description: `Use para ${name}.`, source: "dono/repo", path: `skills/${name}`, commit: "a".repeat(40), tree: "d".repeat(40), onlyWhenAsked: false, needsComputer: false,
  files: { "SKILL.md": `# ${name}` }, ...changes,
});

describe("as skills que a pessoa instala", () => {
  it("guarda os textos e so os entrega a dona", async () => {
    const pdf = await installPersonSkill(store(), "ana", skill("pdf", { onlyWhenAsked: true, files: { "SKILL.md": "corpo", "references/a.md": "apoio" } }));

    expect(await store().list("ana")).toEqual([pdf]);
    expect(pdf).toMatchObject({ name: "pdf", source: "dono/repo", onlyWhenAsked: true, needsComputer: false });
    expect(pdf).not.toHaveProperty("files");
    expect(await store().read("ana", [pdf.id, "nao-existe"])).toEqual([{ ...pdf, files: { "SKILL.md": "corpo", "references/a.md": "apoio" } }]);
    expect(await store().list("bia")).toEqual([]);
    expect(await store().read("bia", [pdf.id])).toEqual([]);
    await expect(removePersonSkill(store(), "bia", pdf.id)).rejects.toThrow("Skill não encontrada.");
  });

  it("instalar de novo a mesma pasta troca a versao e guarda o id; depois de removida, o id nao volta", async () => {
    const first = await installPersonSkill(store(), "carla", skill("docs"));
    const second = await installPersonSkill(store(), "carla", skill("docs-novo", { source: "Dono/Repo", path: "skills/docs", commit: "b".repeat(40), files: { "SKILL.md": "v2" } }));

    expect(second).toMatchObject({ id: first.id, name: "docs-novo", commit: "b".repeat(40) });
    expect(await store().read("carla", [first.id])).toMatchObject([{ files: { "SKILL.md": "v2" } }]);
    await removePersonSkill(store(), "carla", first.id);
    expect(await store().list("carla")).toEqual([]);
    expect((await installPersonSkill(store(), "carla", skill("docs"))).id).not.toBe(first.id);
  });

  it("recusa o nome repetido, o de uma skill do app e a que passa do limite", async () => {
    await installPersonSkill(store(), "davi", skill("s0"));

    await expect(installPersonSkill(store(), "davi", skill("s0", { source: "outro/repo" }))).rejects.toMatchObject({ code: "skill_name_taken" });
    await expect(installPersonSkill(store(), "davi", skill("tdd"))).rejects.toMatchObject({ code: "skill_name_taken" });
    for (let index = 1; index < MAX_INSTALLED_SKILLS; index += 1) await installPersonSkill(store(), "davi", skill(`s${index}`));
    await expect(installPersonSkill(store(), "davi", skill("mais-uma"))).rejects.toMatchObject({ code: "skill_limit_reached" });
    // No limite, atualizar a que ja esta continua valendo.
    expect(await installPersonSkill(store(), "davi", skill("s0", { commit: "c".repeat(40) }))).toMatchObject({ commit: "c".repeat(40) });
  });
});
