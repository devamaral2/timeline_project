import { PERSON_AGENT_ERROR_MESSAGES, type PersonAgentErrorCode } from "@repo/contracts";

export class PersonAgentError extends Error {
  constructor(readonly code: PersonAgentErrorCode) {
    super(PERSON_AGENT_ERROR_MESSAGES[code]);
    this.name = "PersonAgentError";
  }
}

/** O agente que nao existe para quem pede: de outra pessoa, apagado ou removido. */
export class PersonAgentNotFoundError extends Error {
  constructor() {
    super("Agente não encontrado.");
    this.name = "PersonAgentNotFoundError";
  }
}
