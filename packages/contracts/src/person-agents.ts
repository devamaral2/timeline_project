/**
 * Os agentes da pessoa (spec #509): o que `/api/ai/agents` fala. Os limites, os icones e os codigos tambem sao valores,
 * que as telas perguntam em vez de repetir.
 */
import type { ModelSelection } from "./agent/model.dto";
import type { AgentRole } from "./agent-runs/updates";
import type { RouterModelDto } from "./providers";

/** A lista fechada de icones, na ordem em que a ficha os mostra. */
export const PERSON_AGENT_ICONS = [
  "code", "search", "glasses", "shield", "bot", "lightbulb", "apple", "wallet", "house", "heart-pulse", "dumbbell",
  "book-open", "graduation-cap", "plane", "car", "shopping-cart", "calendar-days", "mail", "pen-line", "chart-line",
  "scale", "wrench", "music", "paw-print",
] as const;
export type PersonAgentIcon = (typeof PERSON_AGENT_ICONS)[number];

/** `receiver` recebe pedidos do Roteador; `checker` (Verificador) e `helper` (Subagente) trabalham por tras. */
export const PERSON_AGENT_KINDS = ["receiver", "checker", "helper"] as const;
export type PersonAgentKind = (typeof PERSON_AGENT_KINDS)[number];

/** Os agentes que vem com o app. Um agente criado pela pessoa nao tem origem. */
export const PERSON_AGENT_ORIGINS = ["programmer", "researcher", "reviewer", "checker", "helper"] as const;
export type PersonAgentOrigin = (typeof PERSON_AGENT_ORIGINS)[number];

/** Limites em pontos de codigo (um emoji vale um). */
export const MAX_PERSON_AGENT_NAME = 30;
export const MAX_PERSON_AGENT_WHEN = 200;
export const MAX_PERSON_AGENT_HOW = 2000;
/** Quantos agentes que recebem pedidos uma pessoa pode ter. */
export const MAX_RECEIVING_AGENTS = 30;

/** Os `code` da recusa de criar ou editar, que as telas traduzem. Os do modelo sao os de `model.dto`. */
export const PERSON_AGENT_ERROR_CODES = [
  "agent_name_required",
  "agent_name_too_long",
  "agent_name_taken",
  "agent_when_required",
  "agent_when_too_long",
  "agent_how_too_long",
  "agent_limit_reached",
  "agent_origin_in_use",
] as const;
export type PersonAgentErrorCode = (typeof PERSON_AGENT_ERROR_CODES)[number];

export interface PersonAgentDto {
  id: string;
  kind: PersonAgentKind;
  origin: PersonAgentOrigin | null;
  name: string;
  icon: PersonAgentIcon;
  /** Quando usar. Em quem trabalha por tras e um texto do app, que nao se edita. */
  when: string;
  /** Como trabalhar; vazio quando a pessoa nao disse. */
  how: string;
  /** O que pode usar; `null` em quem trabalha por tras. */
  access: AgentRole | null;
  /** `null`: segue a conversa (no Verificador, o modelo do app). */
  model: ModelSelection | null;
}

/** Os campos com que a ficha se preenche: um exemplo ou um pronto removido. */
export interface PersonAgentTemplateDto {
  name: string;
  icon: PersonAgentIcon;
  when: string;
  how: string;
  access: AgentRole | null;
}

export interface RemovedPersonAgentDto extends PersonAgentTemplateDto {
  origin: PersonAgentOrigin;
  kind: PersonAgentKind;
}

/** `GET /api/ai/agents`. */
export interface PersonAgentsDto {
  router: RouterModelDto;
  /** Na ordem da tela: quem recebe pedidos e depois quem trabalha por tras. */
  agents: PersonAgentDto[];
  /** Os prontos que a pessoa removeu, com os textos de fabrica. Recriar um e mandar o `origin` dele. */
  removed: RemovedPersonAgentDto[];
  /** Os exemplos cujo nome ela ainda nao usa. */
  examples: PersonAgentTemplateDto[];
}

/**
 * O corpo do `POST`. Sem `origin` nasce um agente que recebe pedidos; com ele volta um pronto removido. O campo que nao
 * vale para o tipo do agente e ignorado.
 */
export interface CreatePersonAgentInput {
  origin?: PersonAgentOrigin;
  name: string;
  icon: PersonAgentIcon;
  when?: string;
  how?: string;
  access?: AgentRole;
  model?: ModelSelection | null;
}

/** O corpo do `PATCH`: so o que muda. `model: null` volta a seguir a conversa. */
export type UpdatePersonAgentInput = Partial<Omit<CreatePersonAgentInput, "origin">>;
