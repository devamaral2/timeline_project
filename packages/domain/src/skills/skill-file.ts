import { parse } from "yaml";

/** O padrao das Agent Skills (https://agentskills.io/specification). */
export const MAX_SKILL_NAME = 64;
export const MAX_SKILL_DESCRIPTION = 1024;
/** O maior arquivo de uma skill: o que o agente le vai inteiro ao contexto do modelo. */
export const MAX_SKILL_FILE_BYTES = 100 * 1024;

/** O que um `SKILL.md` declara. O que falta vem vazio: quem carrega decide se recusa. */
export interface SkillFile {
  name: string;
  description: string;
  /** `disable-model-invocation: true`: a skill so vale quando a pessoa a pede pelo nome. */
  onlyWhenAsked: boolean;
  /** Do app: a ferramenta sem a qual a skill nao serve (`requires-tool`). */
  requiresTool?: string;
  /** O cabecalho avisa que ela precisa de programas ou de algo do ambiente (`allowed-tools` com o terminal, `compatibility`). */
  needsPrograms: boolean;
  body: string;
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Muita skill traz `description: Use when: ...` sem aspas, que nao e YAML valido: ai cada linha vale por si. */
function looseFields(text: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const line of text.split(/\r?\n/)) {
    // O `trim` tira os espacos do valor: um `\s*` antes do `(.*)` levaria segundos numa linha com muitos (o arquivo e de terceiros).
    const pair = /^([A-Za-z][\w-]*)\s*:(.*)$/.exec(line);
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

/** `allowed-tools` libera o terminal: `Bash`, `Bash(git:*)`, numa linha ou numa lista. */
const USES_TERMINAL = /\bBash\b/;
/** `compatibility` e texto livre: so o que exige algo conta, e nao "feita para tal produto". */
const REQUIRES = /\b(?:requires?|needs?|precisa|exige)\b/i;
const listOf = (value: unknown): string => (Array.isArray(value) ? value.map(textOf).join(" ") : textOf(value));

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
    needsPrograms: USES_TERMINAL.test(listOf(fields["allowed-tools"])) || REQUIRES.test(textOf(fields.compatibility)),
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
