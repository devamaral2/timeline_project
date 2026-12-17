import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRoleCatalog, loadRoleCatalog, ROLE_NAMES, type RoleDefinition } from "../roles/catalog";
import { assertRoleSkills } from "./role-skills";
import { createSkillCatalog, loadSkillCatalog, type Skill, SKILLS_DIR } from "./skills";

const skill = (name: string, hasScripts = false): Skill => ({ name, description: `A skill ${name}.`, dir: `/skills/${name}`, hasScripts });

const role = (name: RoleDefinition["name"], overrides: Partial<RoleDefinition> = {}): RoleDefinition => ({
  name,
  instructions: `# Papel: ${name}`,
  capabilities: [],
  mcpServers: [],
  skills: [],
  maxTurns: 1,
  compaction: { enabled: true, thresholdPercent: 0.8, keepRecentTokens: 1, reserveTokens: 1 },
  ...overrides,
});

const rolesOf = (overrides: Partial<Record<RoleDefinition["name"], Partial<RoleDefinition>>>) =>
  createRoleCatalog({ organizador: role("organizador", overrides.organizador), researcher: role("researcher", overrides.researcher), coder: role("coder", overrides.coder) });

describe("as skills de cada papel (o invariante do TDD item 5)", () => {
  it("uma skill com scripts/ so em papel que exige o workspace", () => {
    const skills = createSkillCatalog([skill("leve"), skill("pesada", true)]);

    expect(() => assertRoleSkills(rolesOf({ coder: { skills: ["leve", "pesada"], requires: ["workspace"] } }), skills)).not.toThrow();
    expect(() => assertRoleSkills(rolesOf({ researcher: { skills: ["pesada"] } }), skills)).toThrow(
      'The skill "pesada" has a scripts/ folder, so only a role that requires the workspace may list it; the role "researcher" does not',
    );
  });

  it("uma skill sem scripts/ entra em qualquer papel", () => {
    expect(() => assertRoleSkills(rolesOf({ organizador: { skills: ["leve"] } }), createSkillCatalog([skill("leve")]))).not.toThrow();
  });

  it("o invariante vem do campo `requires` do catalogo, nao de um papel pelo nome", () => {
    const skills = createSkillCatalog([skill("pesada", true)]);

    expect(() => assertRoleSkills(rolesOf({ researcher: { skills: ["pesada"], requires: ["workspace"] } }), skills)).not.toThrow();
  });

  it("um papel que lista uma skill que nao esta em skills/ derruba a partida, dizendo papel e skill", () => {
    expect(() => assertRoleSkills(rolesOf({ researcher: { skills: ["fantasma"] } }), createSkillCatalog([skill("leve")]))).toThrow(
      'The role "researcher" lists the skill "fantasma", which is not in the skills folder (leve)',
    );
  });

  it("uma skill repetida na lista de um papel e erro (a lista do prompt nao pode ter duas)", () => {
    expect(() => assertRoleSkills(rolesOf({ researcher: { skills: ["leve", "leve"] } }), createSkillCatalog([skill("leve")]))).toThrow(/more than once/);
  });
});

describe("as skills que o servico entrega", () => {
  const skills = loadSkillCatalog();
  const roles = loadRoleCatalog();

  it("o catalogo real passa pelo invariante", () => {
    expect(() => assertRoleSkills(roles, skills)).not.toThrow();
  });

  it("web-research serve ao researcher e ao coder, e o organizador nao tem skills (TDD 3.1)", () => {
    expect(ROLE_NAMES.map((name) => roles.get(name).skills)).toEqual([[], ["web-research"], ["web-research"]]);
  });

  it("toda skill da pasta serve a algum papel (nenhuma fica sem uso)", () => {
    const used = new Set(ROLE_NAMES.flatMap((name) => roles.get(name).skills));
    expect(skills.list().filter((entry) => !used.has(entry.name)).map((entry) => entry.name)).toEqual([]);
  });

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => (statSync(join(dir, entry)).isDirectory() ? files(join(dir, entry)) : [join(dir, entry)]));

  // O que so existe na maquina do dono. Os helpers do toolcraft e o manifesto existem dentro do codemode (fase 10): ver o teste abaixo.
  it.each([
    ["obscura", /obscura/i],
    ["agent-browser", /agent-browser/i],
    ["o /tmp da maquina do dono", /(^|[\s"'`(=])\/tmp\//m],
    ["um caminho do home do dono", /\/home\/|~\/\.pi|\.pi\/(agent|skills)/],
    ["pdftotext e pdftoppm (o shell do dono)", /pdftotext|pdftoppm/],
  ])("nenhuma skill cita %s", (_what, pattern) => {
    const found = files(SKILLS_DIR).filter((file) => pattern.test(readFileSync(file, "utf8")));
    expect(found).toEqual([]);
  });

  it("uma skill que cita os helpers do codemode ou o manifesto so serve a papeis que tem a capability codemode", () => {
    const cites = /\$(settled|unwrap|json|clip|keep)\b|codemode_provenance/;
    const citing = skills.list().filter((entry) => files(entry.dir).some((file) => cites.test(readFileSync(file, "utf8"))));

    expect(citing.map((entry) => entry.name)).toContain("web-research");
    for (const entry of citing) {
      for (const name of ROLE_NAMES.filter((role) => roles.get(role).skills.includes(entry.name))) {
        expect(roles.get(name).capabilities, `${entry.name} em ${name}`).toContain("codemode");
      }
    }
  });

  it("o detector de citacoes pega o que procura (o teste nao passa por nao olhar)", () => {
    expect(/obscura/i.test("use o Obscura")).toBe(true);
    expect(/(^|[\s"'`(=])\/tmp\//m.test("grave em /tmp/x.json")).toBe(true);
    expect(/\$(settled|unwrap|json|clip|keep)\b/.test("$unwrap(result)")).toBe(true);
  });
});
