import { type AgentRole, type AvailableSkillDto, SKILL_ERROR_MESSAGES, type SkillErrorCode, type SkillInstallationDto, type SkillState } from "@repo/contracts";
import type { AgentLimits } from "./features";
import { AGENT_TEXTS } from "./texts";

/** As regras da tela "Instalar skill" (ADR 0096). Funções puras, sem React, para o Android as reproduzir pelas fixtures. */

/** O que a linha oferece: um botão, ou só o texto de por que não há o que fazer. */
export function skillAction(state: SkillState): { text: string; installs: boolean } {
  switch (state) {
    case "new":
      return { text: AGENT_TEXTS.install, installs: true };
    case "update":
      return { text: AGENT_TEXTS.updateSkill, installs: true };
    case "installed":
      return { text: AGENT_TEXTS.skillInstalled, installs: false };
    case "app":
      return { text: AGENT_TEXTS.skillFromApp, installs: false };
  }
}

/** O que vale saber da skill antes de instalar. */
export function skillWarnings({ needsComputer, onlyWhenAsked }: Pick<AvailableSkillDto, "needsComputer" | "onlyWhenAsked">): string[] {
  return [...(needsComputer ? [AGENT_TEXTS.skillNeedsComputer] : []), ...(onlyWhenAsked ? [AGENT_TEXTS.skillOnlyWhenAsked] : [])];
}

/** A skill nova já entra ligada no rascunho aberto; a atualizada fica como estava em cada agente. */
export function withInstalled<Draft extends AgentLimits>(draft: Draft, { skill }: SkillInstallationDto, before: SkillState): Draft {
  if (before === "update" || !usable(draft.access, skill) || draft.skills.includes(skill.id)) return draft;
  return { ...draft, skills: [...draft.skills, skill.id] };
}

/** O que a tela diz depois de instalar. */
export function installNotice(access: AgentRole, { skill, skippedFiles }: SkillInstallationDto, before: SkillState): string {
  const done = before === "update" ? AGENT_TEXTS.updated : usable(access, skill) ? AGENT_TEXTS.installedOn : AGENT_TEXTS.installedOff;
  return [done(skill.name), ...(skippedFiles > 0 ? [AGENT_TEXTS.skippedFiles(String(skippedFiles))] : [])].join(" ");
}

const usable = (access: AgentRole, skill: { needsComputer: boolean }) => access === "coder" || !skill.needsComputer;

/** A recusa do servidor em palavras da tela. */
export function skillErrorText(code: string | undefined): string {
  return code && Object.hasOwn(SKILL_ERROR_MESSAGES, code) ? SKILL_ERROR_MESSAGES[code as SkillErrorCode] : AGENT_TEXTS.skillFailed;
}
