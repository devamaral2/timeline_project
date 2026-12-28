/**
 * As skills que a pessoa instala do GitHub (ADR 0097): o que `/api/ai/skills` fala. As que vêm com o app são recursos do agente
 * (`agent-features`); estas são da pessoa, e cada agente diz quais usa (`PersonAgentDto.skills`).
 */
import type { AgentRole } from "./agent-runs/updates";

/** Quantas skills uma pessoa pode ter instaladas. */
export const MAX_INSTALLED_SKILLS = 50;
/** O maior endereço que a pessoa escreve. */
export const MAX_SKILL_SOURCE = 300;

export interface InstalledSkillDto {
  id: string;
  /** O nome que a própria skill declara; é por ele que o agente a chama. */
  name: string;
  description: string;
  /** `dono/repositório`, no GitHub. */
  source: string;
  /** O texto na versão instalada, no GitHub. */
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

/** Um arquivo que a ficha do agente abre para ler (ADR 0098): o caminho dentro da pasta e o texto. */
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
  skill_limit_reached: `Você já tem ${MAX_INSTALLED_SKILLS} skills instaladas, o máximo permitido.`,
  skill_github_busy: "O GitHub pediu para esperar. Tente de novo em alguns minutos.",
  skill_github_unavailable: "Não consegui falar com o GitHub. Tente de novo.",
};

/** A que traz programas, ou avisa que precisa deles, só serve a quem tem o computador. */
export const canUseSkill = (access: AgentRole, skill: Pick<InstalledSkillDto, "needsComputer">): boolean => access === "coder" || !skill.needsComputer;

/** As instaladas que este acesso pode ligar. */
export function skillsFor<Skill extends Pick<InstalledSkillDto, "needsComputer">>(access: AgentRole, skills: readonly Skill[]): Skill[] {
  return skills.filter((skill) => canUseSkill(access, skill));
}
