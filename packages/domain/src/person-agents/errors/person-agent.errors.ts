import { MAX_PERSON_AGENT_HOW, MAX_PERSON_AGENT_NAME, MAX_PERSON_AGENT_WHEN, MAX_RECEIVING_AGENTS, type PersonAgentErrorCode } from "@repo/contracts";

const MESSAGES: Record<PersonAgentErrorCode, string> = {
  agent_name_required: "Dê um nome ao agente.",
  agent_name_too_long: `O nome tem no máximo ${MAX_PERSON_AGENT_NAME} caracteres.`,
  agent_name_taken: "Já existe um agente com esse nome.",
  agent_when_required: "Diga quando usar, para o roteador saber escolher.",
  agent_when_too_long: `"Quando usar" tem no máximo ${MAX_PERSON_AGENT_WHEN} caracteres.`,
  agent_how_too_long: `"Como trabalhar" tem no máximo ${MAX_PERSON_AGENT_HOW.toLocaleString("pt-BR")} caracteres.`,
  agent_limit_reached: `Você já tem ${MAX_RECEIVING_AGENTS} agentes que recebem pedidos, o máximo permitido.`,
  agent_origin_in_use: "Este agente já está na sua lista.",
};

export class PersonAgentError extends Error {
  constructor(readonly code: PersonAgentErrorCode) {
    super(MESSAGES[code]);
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
