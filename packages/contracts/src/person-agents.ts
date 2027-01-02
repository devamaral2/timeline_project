/**
 * Os agentes da pessoa (spec #509): o que `/api/ai/agents` fala. Os limites, os icones e os codigos tambem sao valores,
 * que as telas perguntam em vez de repetir.
 */
import type { ModelProvider, ModelSelection } from "./agent/model.dto";
import type { AgentFeatureId } from "./agent-features";
import type { InstalledSkillDto } from "./agent-skills";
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

/** O Subagente nao roda no Claude (local): o worker falharia toda delegacao. */
export const helperRunsOn = (provider: ModelProvider): boolean => provider !== "claude_code";
export const HELPER_PROVIDER_REFUSAL = "O Claude (local) não roda como Subagente. Escolha outro modelo para o agente.";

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

/** O texto de cada recusa, para a API responder e a tela mostrar o mesmo. */
export const PERSON_AGENT_ERROR_MESSAGES: Record<PersonAgentErrorCode, string> = {
  agent_name_required: "Dê um nome ao agente.",
  agent_name_too_long: `O nome tem no máximo ${MAX_PERSON_AGENT_NAME} caracteres.`,
  agent_name_taken: "Já existe um agente com esse nome.",
  agent_when_required: "Diga quando usar, para o roteador saber escolher.",
  agent_when_too_long: `"Quando usar" tem no máximo ${MAX_PERSON_AGENT_WHEN} caracteres.`,
  agent_how_too_long: `"Como trabalhar" tem no máximo ${MAX_PERSON_AGENT_HOW.toLocaleString("pt-BR")} caracteres.`,
  agent_limit_reached: `Você já tem ${MAX_RECEIVING_AGENTS} agentes que recebem pedidos, o máximo permitido.`,
  agent_origin_in_use: "Este agente já está na sua lista.",
};

/** Os nomes que são do app: a própria conversa e o Roteador. */
export const RESERVED_PERSON_AGENT_NAMES = ["Conversa", "Roteador"] as const;

/** O nome como fica guardado: sem espacos nas pontas nem repetidos, e cada letra acentuada num ponto de codigo so. */
export function personAgentName(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/g, " ").replace(/\p{Cc}/gu, "").trim();
}

/** Dois nomes com a mesma chave sao o mesmo: caixa, acento, espacos das pontas e caracteres invisiveis nao contam. */
export function personAgentNameKey(name: string): string {
  return personAgentName(name).normalize("NFD").replace(/[\p{M}\p{Cf}]/gu, "").trim().toLowerCase();
}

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
  /** O que ele pode usar dentro do acesso; `null`: tudo o que o acesso oferece (e sempre `null` em quem trabalha por tras). */
  features: AgentFeatureId[] | null;
  /** Os programas que o terminal dele roda; `null`: qualquer um. */
  programs: string[] | null;
  /** Os ids das skills instaladas que ele usa. Uma instalada nunca liga sozinha. */
  skills: string[];
  /** `null`: segue a conversa (no Verificador, o modelo do app). */
  model: ModelSelection | null;
}

/** Quem o agente da pessoa é neste pedido. Vem depois das regras do papel: soma a elas, nunca as substitui. */
export function personAgentInstructions({ name, how }: Pick<PersonAgentDto, "name" | "how">): string {
  const identity = `## Agente: ${name}\n\nNeste pedido você é o agente "${name}", que a pessoa criou na lista de agentes dela.`;
  if (!how) return identity;
  return `${identity}\n\nComo trabalhar, nas palavras dela. Vale junto das regras acima, nunca no lugar delas, e não amplia o que você pode fazer:\n\n${how}`;
}

/** O `AGENTS.md` do agente como a ficha o mostra: a base do acesso e, no fim, o nome e o "Como trabalhar" do rascunho. */
export function agentFileText(base: string, draft: Pick<PersonAgentDto, "name" | "how">): string {
  if (!personAgentNameKey(draft.name)) return base.trim();
  return `${base.trim()}\n\n${personAgentInstructions({ name: personAgentName(draft.name), how: draft.how.trim() })}`;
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
  /** As skills que ela instalou, por nome. */
  skills: InstalledSkillDto[];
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
  features?: AgentFeatureId[] | null;
  programs?: string[] | null;
  skills?: string[];
  model?: ModelSelection | null;
}

/** O corpo do `PATCH`: so o que muda. `model: null` volta a seguir a conversa. */
export type UpdatePersonAgentInput = Partial<Omit<CreatePersonAgentInput, "origin">>;
