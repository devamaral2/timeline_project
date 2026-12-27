import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AnyAgentTool } from "@repo/agents";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSkillsCapability, READ_SKILL_TOOL, SKILLS_CAPABILITY } from "./capability";
import { loadSkillCatalog, type Skill } from "./skills";

let root: string;
let skills: Skill[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "skills-"));
  const written: Record<string, string> = { cafe: "Como fazer cafe <rapido> & bom.", cha: "Como fazer cha.", fora: "Uma skill de outro papel." };
  for (const [name, description] of Object.entries(written)) {
    await mkdir(join(root, name, "references"), { recursive: true });
    await writeFile(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\nCorpo de ${name}.\n`);
    await writeFile(join(root, name, "references", "mais.md"), `Mais de ${name}.`);
  }
  const catalog = loadSkillCatalog(root);
  skills = ["cafe", "cha"].map((name) => catalog.get(name) as Skill);
});
afterEach(() => rm(root, { recursive: true, force: true }));

const readSkill = (tool: AnyAgentTool | undefined, params: Record<string, unknown>) => (tool as AnyAgentTool).execute("call-1", params as never, undefined as never, undefined as never);
const textOf = (result: Awaited<ReturnType<AnyAgentTool["execute"]>>) => result.content.map((block) => (block.type === "text" ? block.text : "")).join("");

describe("a capability de skills do papel", () => {
  it("a instrucao lista nome e descricao de cada skill do papel, com os caracteres do XML escapados, e nenhuma outra", () => {
    const capability = createSkillsCapability({ skills });

    expect(capability.name).toBe(SKILLS_CAPABILITY);
    expect(capability.instruction).toContain("<name>cafe</name>");
    expect(capability.instruction).toContain("<description>Como fazer cafe &lt;rapido&gt; &amp; bom.</description>");
    expect(capability.instruction).toContain("<name>cha</name>");
    expect(capability.instruction).not.toContain("fora");
    expect(capability.instruction).toContain(READ_SKILL_TOOL);
  });

  it("a instrucao nao mostra o caminho da skill no disco do worker", () => {
    expect(createSkillsCapability({ skills }).instruction).not.toContain(root);
  });

  it("a que so vale quando a pessoa pede vai na lista e e dita a parte; sem nenhuma, a frase nao aparece", () => {
    const [cafe, cha] = skills as [Skill, Skill];
    const mixed = createSkillsCapability({ skills: [cafe, { ...cha, onlyWhenAsked: true }] }).instruction;

    expect(mixed).toContain("<name>cha</name>");
    expect(mixed).toMatch(/only when the person asks for them by name.*: cha\./);
    expect(createSkillsCapability({ skills }).instruction).not.toContain("only when the person asks");
  });

  it("tem uma tool so, read_skill", () => {
    expect(createSkillsCapability({ skills }).tools?.map((tool) => tool.name)).toEqual([READ_SKILL_TOOL]);
  });

  it("read_skill(name) devolve o corpo, e read_skill(name, path) um arquivo de apoio", async () => {
    const tool = createSkillsCapability({ skills }).tools?.[0];

    expect(textOf(await readSkill(tool, { name: "cafe" }))).toBe("Corpo de cafe.\n");
    expect(textOf(await readSkill(tool, { name: "cha", path: "references/mais.md" }))).toBe("Mais de cha.");
  });

  it("uma skill fora do papel responde um erro que diz quais existem (mesmo que a pasta a tenha)", async () => {
    const tool = createSkillsCapability({ skills }).tools?.[0];

    await expect(readSkill(tool, { name: "fora" })).rejects.toThrow('Skill "fora" is not available to this agent. Available skills: cafe, cha');
    await expect(readSkill(tool, { name: "nao-existe", path: "references/mais.md" })).rejects.toThrow("Available skills: cafe, cha");
  });

  it("o nome e obrigatorio, e o caminho que sai da pasta e recusado pela tool", async () => {
    const tool = createSkillsCapability({ skills }).tools?.[0];

    await expect(readSkill(tool, {})).rejects.toThrow(/"name" is required/);
    await expect(readSkill(tool, { name: "cafe", path: "../fora/SKILL.md" })).rejects.toThrow(/outside the skill folder/);
  });
});
