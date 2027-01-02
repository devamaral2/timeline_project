/**
 * As skills que a pessoa instala do GitHub (ADR 0097) ou escreve (ADR 0110): o que `/api/ai/skills` fala. As que vêm com o app são
 * recursos do agente (`agent-features`); estas são da pessoa, e cada agente diz quais usa (`PersonAgentDto.skills`).
 */
import type { AgentRole } from "./agent-runs/updates";

/** Quantas skills uma pessoa pode ter, entre instaladas e criadas. */
export const MAX_INSTALLED_SKILLS = 50;
/** O maior endereço que a pessoa escreve. */
export const MAX_SKILL_SOURCE = 300;
/** Os do padrão das Agent Skills (https://agentskills.io/specification). */
export const MAX_SKILL_NAME = 64;
export const MAX_SKILL_DESCRIPTION = 1024;
/** O teto de um campo de texto na API (`MAX_TEXT_CHARS`). */
export const MAX_SKILL_INSTRUCTIONS = 20_000;

export interface InstalledSkillDto {
  id: string;
  /** O nome que a própria skill declara; é por ele que o agente a chama. */
  name: string;
  description: string;
  /** `dono/repositório`, no GitHub; vazio na que a pessoa escreveu (`isCreatedSkill`). */
  source: string;
  /** O texto na versão instalada, no GitHub; vazio na que a pessoa escreveu. */
  url: string;
  /** A própria skill pede que só se use quando a pessoa a citar. */
  onlyWhenAsked: boolean;
  /** Traz programas para rodar: só serve ao agente que tem o computador. */
  needsComputer: boolean;
}

/** `new` dá para instalar; `installed` já está; `update` está noutra versão; `app` já vem com o app. */
export const SKILL_STATES = ["new", "installed", "update", "app"] as const;
export type SkillState = (typeof SKILL_STATES)[number];

export interface AvailableSkillDto extends Omit<InstalledSkillDto, "id" | "source"> {
  /** A pasta da skill no repositório; vazia quando ele inteiro é a skill. */
  path: string;
  state: SkillState;
}

/** `GET /api/ai/skills/available?source=`. */
export interface AvailableSkillsDto {
  source: string;
  /** A versão lida: instalar usa exatamente ela. */
  commit: string;
  skills: AvailableSkillDto[];
}

/** O corpo de `POST /api/ai/skills`. */
export interface InstallSkillInput {
  source: string;
  commit: string;
  path: string;
}

/** `POST /api/ai/skills`. */
export interface SkillInstallationDto {
  skill: InstalledSkillDto;
  /** Quantos arquivos de apoio ficaram de fora: imagens, links e textos grandes demais. */
  skippedFiles: number;
}

/** A pessoa a escreveu na ficha: não tem repositório, e só ela se edita. */
export const isCreatedSkill = (skill: Pick<InstalledSkillDto, "source">): boolean => skill.source === "";

/** O corpo de `POST /api/ai/skills/created` e de `PUT /api/ai/skills/{skillId}`: o que a pessoa escreve de uma skill. */
export interface SkillTextInput {
  name: string;
  description: string;
  /** O corpo do `SKILL.md`, em markdown. */
  instructions: string;
}

/** Um arquivo que a ficha do agente abre para ler (ADR 0108): o caminho dentro da pasta e o texto. */
export interface ReadableFileDto {
  path: string;
  content: string;
}

/** `GET /api/ai/skills/{skillId}/files` e `GET /api/ai/roles/{role}/files`: a pasta inteira, com o arquivo principal primeiro. */
export interface ReadableFilesDto {
  files: ReadableFileDto[];
}

/** O arquivo principal de uma skill e o de um agente. */
export const SKILL_MAIN_FILE = "SKILL.md";
export const AGENT_MAIN_FILE = "AGENTS.md";

export const SKILL_ERROR_CODES = [
  "skill_source_invalid",
  "skill_source_not_found",
  "skill_none_found",
  "skill_repository_too_large",
  "skill_invalid",
  "skill_too_large",
  "skill_name_taken",
  "skill_limit_reached",
  "skill_github_busy",
  "skill_github_unavailable",
  "skill_name_required",
  "skill_name_invalid",
  "skill_name_too_long",
  "skill_description_required",
  "skill_description_too_long",
  "skill_instructions_required",
  "skill_instructions_too_long",
  "skill_not_editable",
] as const;
export type SkillErrorCode = (typeof SKILL_ERROR_CODES)[number];

/** O texto de cada recusa, para a API responder e a tela mostrar o mesmo. */
export const SKILL_ERROR_MESSAGES: Record<SkillErrorCode, string> = {
  skill_source_invalid: "Escreva dono/repositório ou cole o endereço do GitHub.",
  skill_source_not_found: "Não achei esse repositório. Confira o nome e se ele é público.",
  skill_none_found: "Não achei nenhuma skill aí. Uma skill é uma pasta com o arquivo SKILL.md.",
  skill_repository_too_large: "Esse repositório é grande demais para ler inteiro. Cole o endereço da pasta da skill.",
  skill_invalid: "Essa skill não tem nome ou descrição válidos, então não dá para instalar.",
  skill_too_large: "Essa skill é grande demais para instalar.",
  skill_name_taken: "Já há uma skill com esse nome. Remova a outra antes de instalar esta.",
  skill_limit_reached: `Você já tem ${MAX_INSTALLED_SKILLS} skills instaladas ou criadas, o máximo permitido.`,
  skill_github_busy: "O GitHub pediu para esperar. Tente de novo em alguns minutos.",
  skill_github_unavailable: "Não consegui falar com o GitHub. Tente de novo.",
  skill_name_required: "Escreva o nome.",
  skill_name_invalid: "Use letras, números e hífen.",
  skill_name_too_long: `O nome tem no máximo ${MAX_SKILL_NAME} caracteres.`,
  skill_description_required: "Escreva quando o agente deve usar a skill.",
  skill_description_too_long: `A descrição tem no máximo ${MAX_SKILL_DESCRIPTION.toLocaleString("pt-BR")} caracteres.`,
  skill_instructions_required: "Escreva o que o agente faz com esta skill.",
  skill_instructions_too_long: `As instruções têm no máximo ${MAX_SKILL_INSTRUCTIONS.toLocaleString("pt-BR")} caracteres.`,
  skill_not_editable: "Só dá para editar uma skill que você criou.",
};

/** O nome como fica guardado: `/Notas da Versão` vira `notas-da-versao`. O que não vira letra, número ou hífen fica, para ser recusado. */
export function skillName(raw: string): string {
  return raw.trim().replace(/^\/+/, "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\s-]+/g, "-").replace(/^-|-$/g, "");
}

/** O texto como fica guardado: o nome no formato das skills, a descrição numa linha só e as instruções sem sobra nas pontas. */
export function skillText({ name, description, instructions }: SkillTextInput): SkillTextInput {
  return {
    name: skillName(name),
    description: description.replace(/\s+/g, " ").replace(/\p{Cc}/gu, "").trim(),
    instructions: instructions.replace(/\r\n?/g, "\n").trim(),
  };
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** O que impede de guardar um texto já arrumado por `skillText`, em cada campo. Nome repetido e limite, só quem tem a lista sabe. */
export function skillTextProblems({ name, description, instructions }: SkillTextInput): Partial<Record<keyof SkillTextInput, SkillErrorCode>> {
  const problems: Partial<Record<keyof SkillTextInput, SkillErrorCode>> = {};
  if (!name) problems.name = "skill_name_required";
  else if (!SKILL_NAME.test(name)) problems.name = "skill_name_invalid";
  else if (name.length > MAX_SKILL_NAME) problems.name = "skill_name_too_long";
  if (!description) problems.description = "skill_description_required";
  else if (description.length > MAX_SKILL_DESCRIPTION) problems.description = "skill_description_too_long";
  if (!instructions) problems.instructions = "skill_instructions_required";
  else if (instructions.length > MAX_SKILL_INSTRUCTIONS) problems.instructions = "skill_instructions_too_long";
  return problems;
}

/** Aspas sempre: sem elas, `123`, `true` e uma descrição com dois pontos deixam de ser texto no YAML. */
const quoted = (value: string): string => `"${value.replace(/[\\"]/g, "\\$&")}"`;

/** O `SKILL.md` de um texto já arrumado por `skillText`: o que se guarda e o que a ficha mostra em "Ver pronto". */
export function skillFileText({ name, description, instructions }: SkillTextInput): string {
  return `---\nname: ${quoted(name)}\ndescription: ${quoted(description)}\n---\n\n${instructions}\n`;
}

/** A que traz programas, ou avisa que precisa deles, só serve a quem tem o computador. */
export const canUseSkill = (access: AgentRole, skill: Pick<InstalledSkillDto, "needsComputer">): boolean => access === "coder" || !skill.needsComputer;

/** As instaladas que este acesso pode ligar. */
export function skillsFor<Skill extends Pick<InstalledSkillDto, "needsComputer">>(access: AgentRole, skills: readonly Skill[]): Skill[] {
  return skills.filter((skill) => canUseSkill(access, skill));
}
