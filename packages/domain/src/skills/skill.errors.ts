import { SKILL_ERROR_MESSAGES, type SkillErrorCode } from "@repo/contracts";

/** Uma recusa de instalar, criar ou editar uma skill; a mensagem e a que a tela mostra. */
export class SkillError extends Error {
  constructor(readonly code: SkillErrorCode) {
    super(SKILL_ERROR_MESSAGES[code]);
    this.name = "SkillError";
  }
}

export class SkillNotFoundError extends Error {
  constructor() {
    super("Skill não encontrada.");
    this.name = "SkillNotFoundError";
  }
}
