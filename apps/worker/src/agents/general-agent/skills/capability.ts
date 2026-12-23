import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { readSkillFile } from "./read-skill";
import type { Skill } from "./skills";

export const SKILLS_CAPABILITY = "skills";
export const READ_SKILL_TOOL = "read_skill";

export interface SkillsCapabilityOptions {
  /** So as skills do papel: o que fica fora da lista tambem fica fora da tool, mesmo que a pasta de skills do worker a tenha. */
  skills: readonly Skill[];
}

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/**
 * A lista que o prompt traz, no formato XML do padrao das Agent Skills (https://agentskills.io/integrate-skills). Adaptada de
 * `formatSkillsForPrompt` de `@earendil-works/pi-coding-agent@1.9.1` (`dist/core/skills.js`), MIT: o modelo carrega a skill por
 * `read_skill` (nao ha `read` de arquivo), entao a lista nao traz o caminho no disco.
 */
function formatSkills(skills: readonly Skill[]): string {
  return [
    "The following skills hold specialized instructions for specific tasks.",
    `When a task matches the description of a skill, call ${READ_SKILL_TOOL} with its name to load it before you start. A skill may point to files of its own (references/...): load one with ${READ_SKILL_TOOL}(name, path), a path relative to the skill.`,
    "",
    "<available_skills>",
    ...skills.flatMap((skill) => ["  <skill>", `    <name>${escapeXml(skill.name)}</name>`, `    <description>${escapeXml(skill.description)}</description>`, "  </skill>"]),
    "</available_skills>",
  ].join("\n");
}

function argument(params: unknown, key: "name" | "path"): string | undefined {
  const value = (params as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * As Skills do papel (TDD item 5): a lista de nome e descricao no prompt, e `read_skill(name, path?)` para o corpo ou um arquivo de
 * apoio, confinado a pasta da skill (`readSkillFile`). Nao confundir com as skills do `AGENT_FILES_DIR` (ADR 0005), que o dono
 * edita pelo app.
 */
export function createSkillsCapability(options: SkillsCapabilityOptions): AgentCapability {
  const byName = new Map(options.skills.map((skill) => [skill.name, skill]));
  const available = options.skills.map((skill) => skill.name).join(", ");
  const readSkill: AnyAgentTool = {
    name: READ_SKILL_TOOL,
    label: "Read skill",
    description:
      "Loads a skill of this role: its instructions, or, with path, a supporting file of the skill (a path relative to the skill folder, like references/guide.md).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The name of the skill, as listed in the prompt." },
        path: { type: "string", description: "Optional: a file of the skill, relative to its folder. Without it, the skill's instructions." },
      },
      required: ["name"],
    },
    execute: async (_toolCallId, params) => {
      const name = argument(params, "name")?.trim();
      if (!name) throw new Error('The argument "name" is required: the name of a skill, as listed in the prompt');
      const skill = byName.get(name);
      if (!skill) throw new Error(`Skill "${name}" is not available in this role. Available skills: ${available === "" ? "none" : available}`);
      const path = argument(params, "path");
      return { content: [{ type: "text" as const, text: await readSkillFile(skill, path) }], details: { name, path: path ?? null } };
    },
  };
  // O que `read_skill` devolve sao as instrucoes da skill, do repo: vai ao modelo sem a moldura do conteudo de fora.
  return { name: SKILLS_CAPABILITY, tools: [readSkill], instruction: formatSkills(options.skills), returnsInstructions: true };
}
