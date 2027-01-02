import {
  type CompanyModelDto, effectiveEffort, effectiveSelection, findChoice, FREE_PROVIDER_ID, helperRunsOn, isMachineProviderId, MACHINE_PROVIDER_LABEL,
  MODEL_EFFORTS, type ModelCompanyDto,
  type ModelConnectionDto, type ModelEffort, type ModelProvider, type ModelSelection, type PersonAgentIcon, type PersonAgentOrigin,
} from "@repo/contracts";
import { EFFORT_LABELS } from "@/lib/agent-chat/model-selection";
import { PICKER_TEXTS as TEXTS } from "./texts";

export { findChoice };

/**
 * As regras do seletor de modelo (spec #509): o que cada alvo pode escolher, o que vale no pedido, que controle de esforço
 * aparece, as abas dos provedores e a ordem da busca. Funções puras, sem React, para o Android as reproduzir pelas fixtures.
 */

/**
 * De quem é o modelo que se escolhe: a conversa, o padrão da pessoa, o Roteador, o Verificador, o Subagente (`helper`) ou um
 * agente que recebe pedidos.
 */
export type PickerTargetKind = "conversation" | "default" | "router" | "checker" | "helper" | "agent";

export interface PickerTarget {
  kind: PickerTargetKind;
  /** O nome na tela; vazio num agente novo ainda sem nome. */
  name: string;
  icon: PersonAgentIcon | "conversation" | "router";
  /** Qual dos prontos o agente é, quando é um. */
  origin?: PersonAgentOrigin | null;
}

/** Os prontos com o nome de fábrica se dizem "do programador"; renomeados ou criados, "de {nome}". */
const FACTORY_NAMES: Record<PersonAgentOrigin, string> = {
  programmer: "Programador", researcher: "Pesquisador", reviewer: "Revisor", checker: "Verificador", helper: "Subagente",
};

export function pickerTitle(target: PickerTarget): string {
  if (target.kind === "conversation") return "Modelo da conversa";
  if (target.kind === "default") return "Modelo padrão";
  if (target.kind === "router") return "Modelo do roteador";
  if (!target.name) return "Modelo do novo agente";
  const factory = target.origin ? FACTORY_NAMES[target.origin] : undefined;
  return factory === target.name ? `Modelo do ${factory.toLowerCase()}` : `Modelo de ${target.name}`;
}

/** O Roteador e o Verificador leem o que a pessoa escreve e o que vem de fora: só o que a regra de privacidade aceita. */
export function isRestricted(kind: PickerTargetKind): boolean {
  return kind === "router" || kind === "checker";
}

/**
 * As conexões que o alvo aceita, por empresa; modelo sem conexão e empresa sem modelo somem. `privateProviders` é o que o
 * servidor diz que garante a privacidade (`RouterModelDto.providers`). O uso grátis só vale na conversa; o padrão da pessoa e
 * o Subagente não aceitam o Claude (local).
 */
export function allowedCompanies(
  companies: readonly ModelCompanyDto[], kind: PickerTargetKind, privateProviders: readonly ModelProvider[] = [],
): readonly ModelCompanyDto[] {
  if (kind === "conversation") return companies;
  const allowed = (provider: ModelProvider) => {
    if (isRestricted(kind)) return privateProviders.includes(provider);
    if (kind === "helper" && !helperRunsOn(provider)) return false;
    if (kind === "default" && provider === "claude_code") return false;
    return provider !== FREE_PROVIDER_ID;
  };
  return companies.flatMap((company) => {
    const models = company.models.flatMap((model) => {
      const connections = model.connections.filter((connection) => allowed(connection.provider));
      return connections.length > 0 ? [{ ...model, connections }] : [];
    });
    return models.length > 0 ? [{ ...company, models }] : [];
  });
}

export interface ModelEntry {
  company: ModelCompanyDto;
  model: CompanyModelDto;
}

export function connectionKey({ provider, model }: Pick<ModelSelection, "provider" | "model">): string {
  return `${provider}|${model}`;
}

/** O que a pessoa pediu num alvo, além do que vai no pedido. Volta quando o modelo escolhido aceita. */
export interface PickerMemory {
  /** O nível pedido (a conversa o guarda na própria escolha). */
  effort?: ModelEffort | undefined;
  /** A conexão que a pessoa tocou. */
  provider?: ModelProvider | undefined;
  /** "Pensar antes de responder" desligado (`true`) ou ligado, por modelo. */
  thinkOff: Readonly<Record<string, boolean>>;
  /** Ultracode por conexão. */
  ultracode: Readonly<Record<string, boolean>>;
  /** Modo rápido por conexão e modelo (`connectionKey`). */
  fast: Readonly<Record<string, boolean>>;
  /** "Não coletar meus dados" por conexão: vale para todo modelo dela. */
  noDataCollection: Readonly<Record<string, boolean>>;
}

export const EMPTY_MEMORY: PickerMemory = { thinkOff: {}, ultracode: {}, fast: {}, noDataCollection: {} };

/** Um modelo que só liga ou desliga o pensamento ("Nenhum" e um nível): o nível que "ligado" manda. */
export function thinkLevel(efforts: readonly ModelEffort[]): ModelEffort | undefined {
  return efforts.length === 2 && efforts.includes("none") ? efforts.find((effort) => effort !== "none") : undefined;
}

/** A escolha como ela vale e vai no pedido: o nível efetivo e só as chaves que a conexão tem. */
export function sentSelection(asked: ModelSelection, companies: readonly ModelCompanyDto[], memory: PickerMemory = EMPTY_MEMORY): ModelSelection {
  const choice = findChoice(companies, asked);
  const think = choice && thinkLevel(choice.connection.efforts);
  if (!choice || !think) return effectiveSelection(asked, companies);
  const off = memory.thinkOff[choice.model.id] ?? asked.effort === "none";
  return effectiveSelection({ ...asked, effort: off ? "none" : think }, companies);
}

export interface Picked {
  asked: ModelSelection;
  memory: PickerMemory;
}

/** Guarda as chaves da escolha atual, para elas voltarem quando a pessoa voltar a este modelo ou conexão. */
function remember(asked: ModelSelection | null, companies: readonly ModelCompanyDto[], memory: PickerMemory): PickerMemory {
  const connection = asked && findChoice(companies, asked)?.connection;
  if (!asked) return memory;
  // Um modelo que saiu da lista leva a exigência para o que entra no lugar dele: ela nunca some sem a pessoa a desligar.
  if (!connection) return asked.noDataCollection ? { ...memory, noDataCollection: { ...memory.noDataCollection, [asked.provider]: true } } : memory;
  return {
    ...memory,
    ...(connection.fast ? { fast: { ...memory.fast, [connectionKey(asked)]: Boolean(asked.fast) } } : {}),
    ...(connection.ultracode ? { ultracode: { ...memory.ultracode, [asked.provider]: Boolean(asked.ultracode) } } : {}),
    ...(connection.noDataCollection ? { noDataCollection: { ...memory.noDataCollection, [asked.provider]: Boolean(asked.noDataCollection) } } : {}),
  };
}

function through(connection: ModelConnectionDto, effort: ModelEffort, memory: PickerMemory): ModelSelection {
  const { provider, model } = connection;
  return {
    provider,
    model,
    effort,
    ...(connection.fast && memory.fast[connectionKey(connection)] ? { fast: true } : {}),
    ...(connection.ultracode && memory.ultracode[provider] ? { ultracode: true } : {}),
    ...(connection.noDataCollection && memory.noDataCollection[provider] ? { noDataCollection: true } : {}),
  };
}

/**
 * Outro modelo: a conexão pedida (a tocada, ou a da escolha atual) se ele a oferece, senão a primeira; a pedida fica
 * guardada e volta num modelo que a tem. O nível pedido segue o mesmo. Tocar no modelo que já está escolhido não muda nada.
 */
export function chooseEntry(asked: ModelSelection | null, model: CompanyModelDto, companies: readonly ModelCompanyDto[], memory: PickerMemory): Picked | undefined {
  if (asked && model.connections.some((item) => item.provider === asked.provider && item.model === asked.model)) return undefined;
  const wanted = memory.provider ?? asked?.provider;
  const connection = model.connections.find((item) => item.provider === wanted) ?? model.connections[0];
  if (!connection) return undefined;
  const next = { ...remember(asked, companies, memory), provider: wanted };
  return { asked: through(connection, asked?.effort ?? memory.effort ?? "medium", next), memory: next };
}

export function chooseConnection(asked: ModelSelection, connection: ModelConnectionDto, companies: readonly ModelCompanyDto[], memory: PickerMemory): Picked {
  const next = { ...remember(asked, companies, memory), provider: connection.provider };
  return { asked: through(connection, asked.effort, next), memory: next };
}

export function chooseLevel(asked: ModelSelection, effort: ModelEffort, memory: PickerMemory): Picked {
  return { asked: { ...asked, effort }, memory: { ...memory, effort } };
}

/** "Pensar antes de responder" num modelo. O nível pedido não muda: ele volta num modelo com degraus. */
export function chooseThinking(asked: ModelSelection, modelId: string, on: boolean, memory: PickerMemory): Picked {
  return { asked, memory: { ...memory, thinkOff: { ...memory.thinkOff, [modelId]: !on } } };
}

export type PickerSwitchId = "ultracode" | "fast" | "noDataCollection";

export function chooseSwitch(asked: ModelSelection, id: PickerSwitchId, on: boolean, memory: PickerMemory): Picked {
  const { [id]: _previous, ...rest } = asked;
  const next = id === "fast"
    ? { ...memory, fast: { ...memory.fast, [connectionKey(asked)]: on } }
    : { ...memory, [id]: { ...memory[id], [asked.provider]: on } };
  return { asked: on ? { ...rest, [id]: true } : rest, memory: next };
}

/**
 * O modelo que o servidor guardou (um agente, o Roteador ou o padrão), com o que a pessoa pediu nesta sessão: o nível pedido
 * vale enquanto resulta no que está guardado; mudado por outro caminho, vale o guardado.
 */
export function storedView(
  stored: ModelSelection | null, companies: readonly ModelCompanyDto[], memory: PickerMemory,
): { asked: ModelSelection | null; memory: PickerMemory } {
  if (!stored) return { asked: null, memory };
  const choice = findChoice(companies, stored);
  if (!choice) return { asked: stored, memory };
  const next = remember(stored, companies, memory);
  if (thinkLevel(choice.connection.efforts)) {
    return {
      asked: { ...stored, effort: memory.effort ?? (stored.effort === "none" ? "medium" : stored.effort) },
      memory: { ...next, thinkOff: { ...next.thinkOff, [choice.model.id]: stored.effort === "none" } },
    };
  }
  const wanted = memory.effort;
  const keeps = wanted !== undefined && effectiveEffort(wanted, choice.connection.efforts) === stored.effort;
  return { asked: keeps ? { ...stored, effort: wanted } : stored, memory: next };
}

export type EffortControl =
  | { kind: "text"; text: string }
  | { kind: "think"; on: boolean }
  | { kind: "steps"; levels: readonly ModelEffort[]; chosen: ModelEffort };

/** O nível que vale, por extenso: "esforço médio", "pensa antes", "sem pensar antes" ou nada. */
export function levelText(sent: ModelSelection, companies: readonly ModelCompanyDto[]): string {
  const efforts = findChoice(companies, sent)?.connection.efforts;
  if (efforts && thinkLevel(efforts)) return sent.effort === "none" ? TEXTS.doesNotThink : TEXTS.thinks;
  if (efforts && efforts.every((effort) => effort === "none")) return "";
  return TEXTS.level(EFFORT_LABELS[sent.effort]);
}

export interface EffortInput {
  kind: PickerTargetKind;
  asked: ModelSelection | null;
  companies: readonly ModelCompanyDto[];
  memory: PickerMemory;
  /** O que a conversa usa agora, para quem a segue; `null` sem saber. */
  conversation: { sent: ModelSelection; companies: readonly ModelCompanyDto[] } | null;
}

export function effortControl({ kind, asked, companies, memory, conversation }: EffortInput): EffortControl {
  const text = (value: string): EffortControl => ({ kind: "text", text: value });
  if (isRestricted(kind)) return text(TEXTS.privacy);
  if (!asked) return text(kind === "default" ? "" : TEXTS.follows(conversation ? levelText(conversation.sent, conversation.companies) : ""));
  const choice = findChoice(companies, asked);
  if (!choice) return text(TEXTS.unavailable);
  const efforts = MODEL_EFFORTS.filter((effort) => choice.connection.efforts.includes(effort));
  const sent = sentSelection(asked, companies, memory);
  if (thinkLevel(efforts)) return { kind: "think", on: sent.effort !== "none" };
  if (efforts.length > 1) return { kind: "steps", levels: efforts, chosen: sent.effort };
  const only = efforts[0];
  return text(only && only !== "none" ? TEXTS.alwaysEffort(EFFORT_LABELS[only]) : TEXTS.noEffort);
}

export interface PickerSwitch {
  id: PickerSwitchId;
  label: string;
  hint: string;
  on: boolean;
}

/** Ultracode, Modo rápido e "Não coletar meus dados", só onde a conexão os tem e em quem tem modelo próprio e não é restrito. */
export function pickerSwitches(kind: PickerTargetKind, asked: ModelSelection | null, companies: readonly ModelCompanyDto[]): PickerSwitch[] {
  const connection = asked && !isRestricted(kind) ? findChoice(companies, asked)?.connection : undefined;
  if (!asked || !connection) return [];
  return [
    ...(connection.ultracode ? [{ id: "ultracode" as const, label: TEXTS.ultracode, hint: TEXTS.ultracodeHint, on: Boolean(asked.ultracode) }] : []),
    ...(connection.fast ? [{ id: "fast" as const, label: TEXTS.fast, hint: TEXTS.fastHint, on: Boolean(asked.fast) }] : []),
    ...(connection.noDataCollection
      ? [{ id: "noDataCollection" as const, label: TEXTS.noDataCollection, hint: TEXTS.noDataCollectionHint, on: Boolean(asked.noDataCollection) }]
      : []),
  ];
}

export interface PickerSubtitle {
  /** A empresa do modelo, para o logo; ausente sem modelo. */
  company?: string;
  name: string;
  /** A conexão, ou "da conversa". */
  note?: string;
}

export function pickerSubtitle(
  kind: PickerTargetKind,
  asked: ModelSelection | null,
  companies: readonly ModelCompanyDto[],
  conversation: { sent: ModelSelection; companies: readonly ModelCompanyDto[] } | null,
): PickerSubtitle {
  if (asked) {
    const choice = findChoice(companies, asked);
    return choice
      ? { company: choice.company.id, name: choice.model.name, note: choice.connection.name }
      // O computador desligado sai das opções: o id dele não diz nada a quem lê.
      : { name: asked.model, note: isMachineProviderId(asked.provider) ? MACHINE_PROVIDER_LABEL : asked.provider };
  }
  if (isRestricted(kind) || kind === "default") return { name: TEXTS.appModel };
  const followed = conversation && findChoice(conversation.companies, conversation.sent);
  if (followed) return { company: followed.company.id, name: followed.model.name, note: TEXTS.ofConversation };
  return { name: TEXTS.followConversation };
}

export const FAVORITES_BLOCK = "favorites";

/** Uma aba do seletor: "Favoritos" ou um provedor que a pessoa ligou. A lista mostra uma de cada vez. */
export interface ModelBlock {
  id: string;
  name: string;
  rows: readonly ModelEntry[];
  count: number;
}

/** Se a linha é o modelo escolhido: na aba de um provedor, só pela conexão dele. */
export function isChosen(model: CompanyModelDto, asked: Pick<ModelSelection, "provider" | "model"> | null): boolean {
  return asked !== null && model.connections.some((item) => item.provider === asked.provider && item.model === asked.model);
}

/** O modelo do uso grátis fica sempre nos favoritos, sem estrela para tirar, enquanto o servidor o oferece. */
export function isPinned(model: CompanyModelDto): boolean {
  return model.connections.some((connection) => connection.provider === FREE_PROVIDER_ID);
}

/** Os favoritos que valem: o modelo grátis e depois os guardados, na ordem em que foram guardados. */
function shownFavorites(companies: readonly ModelCompanyDto[], favorites: readonly string[]): readonly string[] {
  const pinned = companies.flatMap((company) => company.models.filter(isPinned).map((model) => model.id));
  return [...pinned, ...favorites.filter((id) => !pinned.includes(id))];
}

/** O Claude (local) primeiro e os demais pelo nome. */
function providerOrder(id: string): number {
  return id === "claude_code" ? 0 : 1;
}

/**
 * As abas: os favoritos, com o modelo grátis no alto, e uma por provedor que a pessoa ligou, só com o que ele oferece. O uso
 * grátis não é um provedor que se liga, então não tem aba. Uma empresa que
 * só chega por um revendedor (a OpenAI pelo OpenRouter) não é uma aba: a pessoa não a ligou.
 */
export function modelBlocks(companies: readonly ModelCompanyDto[], favorites: readonly string[]): ModelBlock[] {
  const entries = companies.flatMap((company) => company.models.map((model): ModelEntry => ({ company, model })));
  const byId = new Map(entries.map((entry) => [entry.model.id, entry] as const));
  const starred = shownFavorites(companies, favorites).flatMap((id) => byId.get(id) ?? []);
  const providers = new Map<string, { name: string; rows: ModelEntry[] }>();
  for (const { company, model } of entries) {
    for (const connection of model.connections) {
      if (connection.provider === FREE_PROVIDER_ID) continue;
      const provider = providers.get(connection.provider) ?? { name: connection.name, rows: [] };
      providers.set(connection.provider, provider);
      provider.rows.push({ company, model: { ...model, connections: [connection] } });
    }
  }
  // Pela ordem dos caracteres, sem a do idioma, para o Android dar a mesma.
  const byName = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
  const ordered = [...providers].sort(([leftId, left], [rightId, right]) =>
    providerOrder(leftId) - providerOrder(rightId) || byName(left.name.toLowerCase(), right.name.toLowerCase()));
  return [
    { id: FAVORITES_BLOCK, name: TEXTS.favorites, rows: starred, count: starred.length },
    ...ordered.map(([id, { name, rows }]) => ({ id, name, rows, count: rows.length })),
  ];
}

/**
 * A aba em que a folha abre: a do modelo escolhido (os favoritos, se ele é um); sem escolhido, os favoritos, se há algum, ou o
 * primeiro provedor.
 */
export function openingBlock(blocks: readonly ModelBlock[], asked: Pick<ModelSelection, "provider" | "model"> | null): string {
  const chosen = blocks.find((block) => block.rows.some((row) => isChosen(row.model, asked)));
  return (chosen ?? blocks.find((block) => block.rows.length > 0))?.id ?? FAVORITES_BLOCK;
}

/** Sem acento e sem caixa. */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

const FAMILY = /^(claude|gpt|gemini|grok|llama|nova|qwen|kimi|glm|minimax|deepseek|mistral|nemotron)[\s-]*/;

/** Um apelido que aponta para o modelo mais novo de uma família fica depois dos modelos de verdade. */
function isAlias({ name, connections }: CompanyModelDto): boolean {
  return /\(mais novo\)|\blatest$/i.test(name) || connections.every((connection) => connection.model.startsWith("~"));
}

export const SEARCH_LIMIT = 60;

/** Os termos de uma busca, sem acento e sem caixa. */
export function searchTerms(query: string): string[] {
  return normalize(query).split(/\s+/).filter(Boolean);
}

/** Se todos os termos são um trecho do texto. */
export function matchesTerms(text: string, terms: readonly string[]): boolean {
  const plain = normalize(text);
  return terms.length > 0 && terms.every((term) => plain.includes(term));
}

/**
 * A busca, só entre as linhas da aba à mostra: cada termo é um trecho de "empresa nome", sem acento. Primeiro (menor soma): os favoritos; depois quem tem os
 * termos no início das palavras, quem tem um termo no início do nome curto e quem não é um apelido; no empate, o catálogo.
 */
export function searchModels(rows: readonly ModelEntry[], favorites: readonly string[], query: string): ModelEntry[] {
  const terms = searchTerms(query);
  const found: { entry: ModelEntry; score: number }[] = [];
  for (const entry of rows) {
    const { company, model } = entry;
    // O modelo do uso grátis leva o nome de verdade: "grátis" também o acha.
    const free = model.connections.find((connection) => connection.provider === FREE_PROVIDER_ID)?.name ?? "";
    const text = normalize(`${company.name} ${model.name} ${free}`);
    if (!matchesTerms(text, terms)) continue;
    const words = text.split(/[\s-]+/);
    const short = normalize(model.name).replace(FAMILY, "");
    const score = (isPinned(model) || favorites.includes(model.id) ? 0 : 200)
      + (terms.every((term) => words.some((word) => word.startsWith(term))) ? 0 : 120)
      + (terms.some((term) => short.startsWith(term)) ? 0 : 20)
      + (isAlias(model) ? 90 : 0);
    found.push({ entry, score });
  }
  // A ordenação é estável: no empate vale a posição no catálogo.
  return found.sort((left, right) => left.score - right.score).slice(0, SEARCH_LIMIT).map((item) => item.entry);
}
