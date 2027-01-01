import { MAX_INSTALLED_SKILLS, skillFileText } from "@repo/contracts";
import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PersonSkillWithFiles } from "../../skills/person-skill-store";
import { createPersonSkill, installPersonSkill, removePersonSkill, updatePersonSkill, writtenSkill } from "../../skills/person-skills";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing";
import { APP_MIGRATIONS_DIR } from "../database/app-database";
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

const written = (name: string, instructions = "1. Leia.") => writtenSkill({ name, description: `Use para ${name}.`, instructions });

describe("as skills que a pessoa escreve", () => {
  it("guarda o SKILL.md montado, sem repositorio, e duas criadas nao sao a mesma", async () => {
    const notas = await createPersonSkill(store(), "eva", written("/Notas da Versão"));
    const treino = await createPersonSkill(store(), "eva", written("treino"));

    expect(notas).toMatchObject({ name: "notas-da-versao", source: "", path: "", commit: "", tree: "", onlyWhenAsked: false, needsComputer: false });
    expect(await store().list("eva")).toEqual([notas, treino]);
    expect(await store().read("eva", [notas.id])).toEqual([
      { ...notas, files: { "SKILL.md": skillFileText({ name: "notas-da-versao", description: "Use para /Notas da Versão.", instructions: "1. Leia." }) } },
    ]);
  });

  it("editar troca o texto e o nome e guarda o id; a de outra pessoa e a do GitHub nao se editam", async () => {
    const notas = await createPersonSkill(store(), "fabio", written("notas"));
    const pdf = await installPersonSkill(store(), "fabio", skill("pdf"));

    expect(await updatePersonSkill(store(), "fabio", notas.id, written("resumo", "Novo."))).toMatchObject({ id: notas.id, name: "resumo" });
    expect((await store().read("fabio", [notas.id]))[0]?.files["SKILL.md"]).toContain("Novo.");
    // O nome que ela mesma ja tinha nao e repetido.
    expect(await updatePersonSkill(store(), "fabio", notas.id, written("resumo", "Outro."))).toMatchObject({ id: notas.id });
    await expect(updatePersonSkill(store(), "gil", notas.id, written("x"))).rejects.toThrow("Skill não encontrada.");
    await expect(updatePersonSkill(store(), "fabio", pdf.id, written("x"))).rejects.toMatchObject({ code: "skill_not_editable" });
    await expect(updatePersonSkill(store(), "fabio", notas.id, written("pdf"))).rejects.toMatchObject({ code: "skill_name_taken" });
    expect((await store().list("fabio")).map((entry) => entry.name)).toEqual(["pdf", "resumo"]);
  });

  it("recusa o texto invalido, o nome repetido, o de uma skill do app e a que passa do limite", async () => {
    expect(() => writtenSkill({ name: "", description: "d", instructions: "i" })).toThrow("Escreva o nome.");
    await createPersonSkill(store(), "hugo", written("s0"));
    await expect(createPersonSkill(store(), "hugo", written("S0"))).rejects.toMatchObject({ code: "skill_name_taken" });
    await expect(createPersonSkill(store(), "hugo", written("tdd"))).rejects.toMatchObject({ code: "skill_name_taken" });
    for (let index = 1; index < MAX_INSTALLED_SKILLS; index += 1) await installPersonSkill(store(), "hugo", skill(`s${index}`));
    await expect(createPersonSkill(store(), "hugo", written("mais-uma"))).rejects.toMatchObject({ code: "skill_limit_reached" });
  });
});

it("a migration das criadas nao muda nenhuma instalada, e so aceita a origem inteira ou nenhuma", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name === "0047_skills_criadas_pela_pessoa.sql");
  const db = new DatabaseSync(":memory:");
  const insert = (id: string, source: string, path: string, commit: string, tree: string) =>
    db.prepare("INSERT INTO person_skills VALUES (?, 'ana', ?, 'd', ?, ?, ?, ?, 1, 0, '{\"SKILL.md\":\"x\"}', '2026-12-30', '2026-12-31')").run(id, id, source, path, commit, tree);
  const rows = () => db.prepare("SELECT * FROM person_skills ORDER BY id").all();
  migrateDatabase(db, { migrations: migrations.slice(0, index) });
  insert("pdf", "dono/repo", "skills/pdf", "a".repeat(40), "b".repeat(40));
  const before = rows();

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  expect(rows()).toEqual(before);
  insert("notas", "", "", "", "");
  expect(() => insert("meia", "", "", "a".repeat(40), "")).toThrow(/CHECK/);
  expect(() => insert("sem-versao", "dono/repo", "", "", "")).toThrow(/CHECK/);
  expect(() => db.exec("UPDATE person_skills SET name = 'pdf' WHERE id = 'notas'")).toThrow(/UNIQUE/);
});
