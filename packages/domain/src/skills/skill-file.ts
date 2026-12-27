import { parse } from "yaml";

/** O padrao das Agent Skills (https://agentskills.io/specification). */
export const MAX_SKILL_NAME = 64;
export const MAX_SKILL_DESCRIPTION = 1024;

/** O que um `SKILL.md` declara. O que falta vem vazio: quem carrega decide se recusa. */
export interface SkillFile {
  name: string;
  description: string;
  /** `disable-model-invocation: true`: a skill so vale quando a pessoa a pede pelo nome. */
  onlyWhenAsked: boolean;
  /** Do app: a ferramenta sem a qual a skill nao serve (`requires-tool`). */
  requiresTool?: string;
  body: string;
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Muita skill traz `description: Use when: ...` sem aspas, que nao e YAML valido: ai cada linha vale por si. */
function looseFields(text: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const line of text.split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (pair) fields[pair[1] as string] = (pair[2] as string).trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  }
  return fields;
}

function fieldsOf(text: string): Record<string, unknown> {
  try {
    const fields: unknown = parse(text, { logLevel: "error" });
    return typeof fields === "object" && fields !== null && !Array.isArray(fields) ? (fields as Record<string, unknown>) : {};
  } catch {
    return looseFields(text);
  }
}

const textOf = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** Le o cabecalho e o corpo de um `SKILL.md`; sem cabecalho, `undefined`. */
export function parseSkillFile(text: string): SkillFile | undefined {
  const match = FRONTMATTER.exec(text);
  if (!match) return undefined;
  const fields = fieldsOf(match[1] ?? "");
  const requiresTool = textOf(fields["requires-tool"]);
  return {
    name: textOf(fields.name),
    description: textOf(fields.description),
    onlyWhenAsked: String(fields["disable-model-invocation"]) === "true",
    ...(requiresTool ? { requiresTool } : {}),
    body: text.slice(match[0].length).replace(/^\s*\r?\n/, ""),
  };
}

/** O que ha de errado com o nome de uma skill, em ingles como o resto do que se diz de um arquivo; vazio quando ele vale. */
export function skillNameProblems(name: string): string[] {
  if (name === "") return ["name is required"];
  const problems: string[] = [];
  if (name.length > MAX_SKILL_NAME) problems.push(`name exceeds ${MAX_SKILL_NAME} characters (${name.length})`);
  if (!/^[a-z0-9-]+$/.test(name)) problems.push("name contains invalid characters (must be lowercase a-z, 0-9, hyphens only)");
  if (name.startsWith("-") || name.endsWith("-")) problems.push("name must not start or end with a hyphen");
  if (name.includes("--")) problems.push("name must not contain consecutive hyphens");
  return problems;
}
