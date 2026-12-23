import {
  type CompanyModelDto, connectionOf, effectiveEffort, effectiveSelection, FREE_PROVIDER_ID, MODEL_EFFORTS, type ModelCompanyDto,
  type ModelConnectionDto, type ModelEffort, type ModelProvider, type ModelSelection, type PersonAgentIcon, type PersonAgentOrigin,
} from "@repo/contracts";
import { EFFORT_LABELS } from "@/lib/agent-chat/model-selection";
import { PICKER_TEXTS as TEXTS } from "./texts";

/**
 * As regras do seletor de modelo (spec #509): o que cada alvo pode escolher, o que vale no pedido, que controle de esforço
 * aparece, a faixa de empresas e a ordem da busca. Funções puras, sem React, para o Android as reproduzir pelas fixtures.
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
    if ((kind === "default" || kind === "helper") && provider === "claude_code") return false;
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

/** Onde está uma escolha: a empresa, o modelo e a conexão; `undefined` quando a conexão não é oferecida aqui. */
export function findChoice(
  companies: readonly ModelCompanyDto[], selection: Pick<ModelSelection, "provider" | "model">,
): (ModelEntry & { connection: ModelConnectionDto }) | undefined {
  for (const company of companies) {
    for (const model of company.models) {
      const connection = model.connections.find((item) => item.provider === selection.provider && item.model === selection.model);
      if (connection) return { company, model, connection };
    }
  }
  return undefined;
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
}

export const EMPTY_MEMORY: PickerMemory = { thinkOff: {}, ultracode: {}, fast: {} };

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
  const connection = asked && connectionOf(companies, asked);
  if (!asked || !connection) return memory;
  return {
    ...memory,
    ...(connection.fast ? { fast: { ...memory.fast, [connectionKey(asked)]: Boolean(asked.fast) } } : {}),
    ...(connection.ultracode ? { ultracode: { ...memory.ultracode, [asked.provider]: Boolean(asked.ultracode) } } : {}),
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

export type PickerSwitchId = "ultracode" | "fast";

export function chooseSwitch(asked: ModelSelection, id: PickerSwitchId, on: boolean, memory: PickerMemory): Picked {
  const { [id]: _previous, ...rest } = asked;
  const next = id === "fast"
    ? { ...memory, fast: { ...memory.fast, [connectionKey(asked)]: on } }
    : { ...memory, ultracode: { ...memory.ultracode, [asked.provider]: on } };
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

/** Ultracode e Modo rápido, só onde a conexão os tem e em quem tem modelo próprio e não é restrito. */
export function pickerSwitches(kind: PickerTargetKind, asked: ModelSelection | null, companies: readonly ModelCompanyDto[]): PickerSwitch[] {
  const connection = asked && !isRestricted(kind) ? connectionOf(companies, asked) : undefined;
  if (!asked || !connection) return [];
  return [
    ...(connection.ultracode ? [{ id: "ultracode" as const, label: TEXTS.ultracode, hint: TEXTS.ultracodeHint, on: Boolean(asked.ultracode) }] : []),
    ...(connection.fast ? [{ id: "fast" as const, label: TEXTS.fast, hint: TEXTS.fastHint, on: Boolean(asked.fast) }] : []),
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
      : { name: asked.model, note: asked.provider };
  }
  if (isRestricted(kind) || kind === "default") return { name: TEXTS.appModel };
  const followed = conversation && findChoice(conversation.companies, conversation.sent);
  if (followed) return { company: followed.company.id, name: followed.model.name, note: TEXTS.ofConversation };
  return { name: TEXTS.followConversation };
}

export const IN_USE_BLOCK = "in-use";
export const FAVORITES_BLOCK = "favorites";

/** Um bloco da lista única: "Em uso", "Favoritos" ou uma empresa. */
export interface ModelBlock {
  id: string;
  name: string;
  rows: readonly ModelEntry[];
  /** A contagem no cabeçalho; "Em uso" não tem. */
  count?: number;
  /** As linhas levam o logo: fora do bloco da empresa não se sabe de quem é. */
  logos: boolean;
}

/** Os blocos da lista: "Em uso" (só se o escolhido não é favorito), os favoritos na ordem guardada e as empresas. */
export function modelBlocks(companies: readonly ModelCompanyDto[], favorites: readonly string[], chosen: string | undefined): ModelBlock[] {
  const entries = new Map(companies.flatMap((company) => company.models.map((model) => [model.id, { company, model }] as const)));
  const starred = favorites.flatMap((id) => entries.get(id) ?? []);
  const inUse = chosen !== undefined && !favorites.includes(chosen) ? entries.get(chosen) : undefined;
  return [
    ...(inUse ? [{ id: IN_USE_BLOCK, name: TEXTS.inUse, rows: [inUse], logos: true }] : []),
    { id: FAVORITES_BLOCK, name: TEXTS.favorites, rows: starred, count: starred.length, logos: true },
    ...companies.map((company) => ({
      id: company.id, name: company.name, count: company.models.length, logos: false,
      rows: company.models.map((model) => ({ company, model })),
    })),
  ];
}

/** O bloco que está no alto da lista rolada até `scrollTop`; `tops` em ordem. */
export function blockAtScroll(tops: readonly { id: string; top: number }[], scrollTop: number): string | undefined {
  let current = tops[0]?.id;
  for (const block of tops) if (block.top <= scrollTop + 8) current = block.id;
  return current;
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

/**
 * A busca: cada termo é um trecho de "empresa nome", sem acento. Primeiro (menor soma): os favoritos; depois quem tem os
 * termos no início das palavras, quem tem um termo no início do nome curto e quem não é um apelido; no empate, o catálogo.
 */
export function searchModels(companies: readonly ModelCompanyDto[], favorites: readonly string[], query: string): ModelEntry[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const found: { entry: ModelEntry; score: number }[] = [];
  for (const company of companies) {
    for (const model of company.models) {
      const text = normalize(`${company.name} ${model.name}`);
      if (!terms.every((term) => text.includes(term))) continue;
      const words = text.split(/[\s-]+/);
      const short = normalize(model.name).replace(FAMILY, "");
      const score = (favorites.includes(model.id) ? 0 : 200)
        + (terms.every((term) => words.some((word) => word.startsWith(term))) ? 0 : 120)
        + (terms.some((term) => short.startsWith(term)) ? 0 : 20)
        + (isAlias(model) ? 90 : 0);
      found.push({ entry: { company, model }, score });
    }
  }
  // A ordenação é estável: no empate vale a posição no catálogo.
  return found.sort((left, right) => left.score - right.score).slice(0, SEARCH_LIMIT).map((item) => item.entry);
}
