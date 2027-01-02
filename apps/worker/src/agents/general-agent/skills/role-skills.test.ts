import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { AGENT_FEATURES, agentFeatureCondition, type AgentFeatureCover, APP_SKILL_NEEDS, featuresOf } from "@repo/contracts";
import { describe, expect, it } from "vitest";
import { createRoleCatalog, loadRoleCatalog, ROLE_NAMES, type RoleDefinition } from "../roles/catalog";
import { assertRoleSkills } from "./role-skills";
import { createSkillCatalog, loadSkillCatalog, type Skill, SKILLS_DIR } from "./skills";

const skill = (name: string, hasScripts = false): Skill => ({ name, description: `A skill ${name}.`, hasScripts, onlyWhenAsked: false, read: async () => "" });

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

describe("as skills que o worker entrega", () => {
  const skills = loadSkillCatalog();
  const roles = loadRoleCatalog();

  it("o catalogo real passa pelo invariante", () => {
    expect(() => assertRoleSkills(roles, skills)).not.toThrow();
  });

  it("cada papel tem as do anterior e mais as suas", () => {
    const [organizador, researcher, coder] = ROLE_NAMES.map((name) => roles.get(name).skills);

    expect(organizador).toEqual(["grilling", "to-questionnaire"]);
    expect(researcher).toEqual(["web-research", "grilling", "to-questionnaire"]);
    expect(coder?.slice(0, 3)).toEqual(researcher);
    expect(coder).toEqual(expect.arrayContaining(["agent-desktop", "tdd", "diagnosing-bugs", "code-review"]));
  });

  it("as skills sao as que a pessoa pode ligar e desligar, no mesmo nivel (ADR 0097)", () => {
    const byRole = Object.fromEntries(ROLE_NAMES.map((name) => [name, AGENT_FEATURES.filter((spec) => spec.group === "skills" && featuresOf(name).includes(spec.id)).map((spec) => (spec.covers as AgentFeatureCover).skill)]));
    for (const name of ROLE_NAMES) expect([...(byRole[name] ?? [])].sort(), name).toEqual([...roles.get(name).skills].sort());
  });

  it("a ficha mostra o nome e a descricao de cada uma como ela os declara, e diz quando ela so vale a pedido", () => {
    const shown = AGENT_FEATURES.filter((spec) => spec.group === "skills").map(({ id, label, hint }) => [label, hint, agentFeatureCondition(id)]);
    const declared = skills.list().map(({ name, description, onlyWhenAsked, requiresTool }) => [name, description, onlyWhenAsked ? "asked" : requiresTool ? "desktop" : undefined]);
    expect([...shown].sort()).toEqual([...declared].sort());
  });

  it("o que so vale a pedido e o que depende da tela vem do cabecalho de cada uma", () => {
    expect(skills.get("agent-desktop")?.requiresTool).toBe("desktop_snapshot");
    expect(skills.get("implement")?.onlyWhenAsked).toBe(true);
    expect(skills.get("tdd")?.onlyWhenAsked).toBe(false);
  });

  it("o que a lista de comandos do chat diz que cada uma exige e o que a montagem confere (ADR 0106)", () => {
    const needs = skills.list().flatMap(({ name, hasScripts, requiresTool }) =>
      requiresTool?.startsWith("desktop_") ? [[name, "computer.desktop"]] : hasScripts ? [[name, "computer"]] : requiresTool ? [[name, requiresTool]] : []);
    expect(Object.fromEntries(needs)).toEqual(APP_SKILL_NEEDS);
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
