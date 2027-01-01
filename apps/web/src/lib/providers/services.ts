import { effectiveEffort, FREE_PROVIDER_ID, type FreeUsageDto, isMachineProviderId, type ModelCompanyDto, type ModelSelection } from "@repo/contracts";
import type { DefaultModelDto, ProviderDto } from "@repo/contracts/providers";
import type { VaultEntryDto, VaultKeyDto } from "@repo/contracts/vault";
import { EFFORT_LABELS } from "@/lib/agent-chat/model-selection";
import { findChoice, thinkLevel } from "@/lib/model-picker/rules";
import { PICKER_TEXTS } from "@/lib/model-picker/texts";
import { SERVICE_PROGRAM } from "@/lib/machines/machines";
import { COMPUTER_MODELS_ID, type ComputerGroup, computerBadges, computerConnected, modelsSearchWords } from "@/lib/machines/models";
import { COMPUTER_MODEL_TEXTS } from "@/lib/machines/model-texts";
import { MACHINE_TEXTS } from "@/lib/machines/texts";
import { CUSTOM_API_TEXTS } from "./custom-texts";
import { PROVIDERS_TEXTS as TEXTS } from "./texts";

/**
 * As regras da página "Provedores" (spec #509): que serviços existem, em que ordem, o que a busca acha e o que cada
 * linha diz. Funções puras, sem React, para o Android as reproduzir pelas fixtures.
 */

/** O provedor do catálogo que entra por uma assinatura: a segunda via do serviço "OpenCode". */
const PLAN_PROVIDER = "opencode-go";
const OPENCODE_PROVIDER = "opencode";

interface ServiceNames {
  name: string;
  /** "da Anthropic": nos rótulos da chave. */
  of: string;
  /** "a Anthropic": na ajuda do formulário. */
  who: string;
  /** "Pela Anthropic": no cartão "Modelo padrão". */
  by: string;
}

/** Os que o desenho põe na frente; os demais vêm depois, na ordem de nome em que o catálogo é publicado. */
const ORDER = ["anthropic", "opencode", "openrouter", "groq", "openai", "xai", "google"];

const NAMES: Readonly<Record<string, ServiceNames>> = {
  anthropic: { name: "Anthropic", of: "da Anthropic", who: "a Anthropic", by: "Pela Anthropic" },
  opencode: { name: "OpenCode", of: "do OpenCode Zen", who: "o OpenCode", by: "Pelo OpenCode Zen" },
  openrouter: { name: "OpenRouter", of: "do OpenRouter", who: "o OpenRouter", by: "Pelo OpenRouter" },
  groq: { name: "Groq", of: "da Groq", who: "a Groq", by: "Pela Groq" },
  openai: { name: "OpenAI", of: "da OpenAI", who: "a OpenAI", by: "Pela OpenAI" },
  xai: { name: "xAI", of: "da xAI", who: "a xAI", by: "Pela xAI" },
  google: { name: "Google", of: "do Google", who: "o Google", by: "Pelo Google" },
};

/** O que se digita para achar um serviço além do nome dele. */
const ALIASES: Readonly<Record<string, string>> = { opencode: "go zen plano", xai: "grok" };

/** O Composio não é um provedor: a chave dele se salva em Conexões e não aparece na página Provedores (ADR 0094). */
export const COMPOSIO_SERVICE = "composio";

/** As ferramentas dos agentes que pedem uma chave da pessoa: não dão modelo, mas têm chave no mesmo vault. */
const TOOL_NAMES: Readonly<Record<string, Omit<ServiceNames, "by">>> = {
  composio: { name: "Composio", of: "do Composio", who: "o Composio" },
  exa: { name: "Exa", of: "da Exa", who: "a Exa" },
  firecrawl: { name: "Firecrawl", of: "do Firecrawl", who: "o Firecrawl" },
  github: { name: "GitHub", of: "do GitHub", who: "o GitHub" },
  "ai-memory": { name: "ai-memory", of: "do ai-memory", who: "o ai-memory" },
};

/** As chaves do vault que não são de um provedor de modelos, no formato de um provedor sem modelos. */
export function toolProviders(entries: readonly VaultEntryDto[]): ProviderDto[] {
  return entries.filter((entry) => TOOL_NAMES[entry.name]).map((entry) => ({
    id: entry.name,
    name: TOOL_NAMES[entry.name]!.name,
    defaultModel: "",
    models: [],
    connected: entry.current?.status === "valid",
    current: entry.current,
    candidate: entry.candidate,
  }));
}

/** As ferramentas que a página Provedores mostra: todas, menos o Composio. */
export function pageTools(entries: readonly VaultEntryDto[]): ProviderDto[] {
  return toolProviders(entries.filter((entry) => entry.name !== COMPOSIO_SERVICE));
}

/** "da Anthropic", "do Composio": de quem é uma chave salva, na pergunta de remover. */
export function keyOwner(id: string, name: string): string {
  if (id === PLAN_PROVIDER) return TEXTS.planActionOf;
  return (NAMES[id] ?? TOOL_NAMES[id])?.of ?? `de ${name}`;
}

export interface Service extends ServiceNames {
  id: string;
  /** O provedor da chave de API. */
  api?: ProviderDto | undefined;
  /** O provedor do plano (OpenCode Go). */
  plan?: ProviderDto | undefined;
  /** Um programa local (Claude, OpenCode ou Codex) pronto num computador ligado da pessoa. */
  local: boolean;
  /** Entra em "Ligados": há chave em uso ou recusada, ou o programa local. Uma chave só conferindo ainda não conta. */
  connected: boolean;
  /** Só a linha "Modelos no computador" (spec #524): os computadores com modelos, e quantos computadores a pessoa tem na lista. */
  computer?: ComputerModelsInput | undefined;
  /** Uma ferramenta dos agentes (Exa, GitHub...), que não dá modelo. */
  tool?: boolean | undefined;
  /** Uma API personalizada (ADR 0098): a pessoa a cadastrou, e a edita e remove aqui. */
  custom?: boolean | undefined;
}

/** O que a página sabe dos modelos dos computadores. */
export interface ComputerModelsInput {
  groups: readonly ComputerGroup[];
  machines: number;
}

/** Uma chave que o serviço já aceitou um dia, ou que ele recusou. */
const settled = (provider: ProviderDto | undefined) =>
  Boolean(provider && (provider.current || provider.candidate?.status === "rejected"));

/** O nome do programa local de um serviço ("Claude (local)"), ou `undefined` quando o serviço não tem programa local. */
export function localWayName(serviceId: string): string | undefined {
  const program = SERVICE_PROGRAM[serviceId];
  return program ? MACHINE_TEXTS.programWay[program] : undefined;
}

/**
 * `locals` são os serviços com um programa local pronto num computador ligado (`servicesWithLocalProgram`). Um computador da pessoa
 * também vem entre os provedores (ADR 0107), mas não é um serviço que pede chave: os modelos dele estão em "Modelos no computador".
 */
export function serviceList(all: readonly ProviderDto[], locals: readonly string[], computer?: ComputerModelsInput): Service[] {
  const providers = all.filter((provider) => !isMachineProviderId(provider.id));
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  const others = providers.map((provider) => provider.id).filter((id) => id !== PLAN_PROVIDER && !ORDER.includes(id));
  const services = [...ORDER, ...others].flatMap((id) => {
    const api = byId.get(id);
    const plan = id === OPENCODE_PROVIDER ? byId.get(PLAN_PROVIDER) : undefined;
    const local = locals.includes(id);
    if (!api && !plan && !local) return [];
    const name = api?.name ?? id;
    const tool = TOOL_NAMES[id];
    const names = tool ? { ...tool, by: "" } : (NAMES[id] ?? { name, of: `de ${name}`, who: "o serviço", by: `Por ${name}` });
    return [{ id, ...names, api, plan, local, connected: local || settled(api) || settled(plan), ...(tool ? { tool: true } : {}), ...(api?.custom ? { custom: true } : {}) }];
  });
  // "Modelos no computador" é a última do catálogo: vem do que os computadores relataram, não de um provedor.
  if (!computer) return services;
  const title = COMPUTER_MODEL_TEXTS.title;
  return [...services, { id: COMPUTER_MODELS_ID, name: title, of: title, who: title, by: title, local: false, connected: computerConnected(computer.groups), computer }];
}

/** Cada termo é o início de uma palavra (acentos contam, como no desenho). Primeiro quem começa com o primeiro termo, depois os ligados; no empate, a ordem. */
export function searchServices(services: readonly Service[], query: string): Service[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const first = terms[0];
  if (!first) return [];
  const score = (service: Service) => (service.name.toLowerCase().startsWith(first) ? 0 : 2) + (service.connected ? 0 : 1);
  return services
    .filter((service) => {
      const extra = service.computer ? modelsSearchWords(service.computer.groups) : (ALIASES[service.id] ?? "");
      const words = `${service.name} ${extra} ${service.local ? (localWayName(service.id) ?? "") : ""}`
        .toLowerCase().split(/[\s()]+/);
      return terms.every((term) => words.some((word) => word.startsWith(term)));
    })
    .sort((left, right) => score(left) - score(right));
}

/** A chave nova esperando o serviço; `no_answer` é quando o worker desistiu de perguntar. */
function candidateState(key: VaultKeyDto | null | undefined): "checking" | "no_answer" | "rejected" | undefined {
  if (!key || key.status === "valid") return undefined;
  if (key.status === "rejected") return "rejected";
  return key.checkFailed ? "no_answer" : "checking";
}

const isRefused = (provider: ProviderDto) =>
  provider.current?.status === "rejected" || (!provider.current && provider.candidate?.status === "rejected");

export type BadgeIcon = "alert" | "key" | "account" | "computer";

export interface RowBadge {
  text: string;
  icon?: BadgeIcon;
  /** Os caracteres de uma chave saem em letra de máquina. */
  mono?: boolean;
  alert?: boolean;
}

export function rowBadges(service: Service): RowBadge[] {
  if (service.computer) return computerBadges(service.computer.groups);
  const { api, plan } = service;
  const providers = [api, plan].filter((provider) => provider !== undefined);
  const badges: RowBadge[] = [];
  if (providers.some(isRefused)) badges.push({ icon: "alert", text: TEXTS.refused, alert: true });
  if (api?.current && !isRefused(api)) {
    const { lastFour } = api.current;
    badges.push(lastFour ? { icon: "key", text: lastFour, mono: true } : { icon: "key", text: TEXTS.keySaved });
  }
  if (plan?.current && !isRefused(plan)) badges.push({ icon: "account", text: TEXTS.planBadge });
  if (service.local) badges.push({ icon: "computer", text: localWayName(service.id) ?? "" });
  if (badges.length > 0) return badges;
  const pending = providers.map((provider) => candidateState(provider.candidate));
  if (pending.includes("checking")) return [{ text: TEXTS.checkingBadge }];
  if (pending.includes("no_answer")) return [{ text: TEXTS.noAnswerBadge }];
  return [{ text: TEXTS.keyWay }];
}

export type KeyWay = "key" | "plan";

/** O subtítulo de uma via de chave: a situação dela, ao lado do campo. */
export function wayStatus(way: KeyWay, provider: ProviderDto, tool = false): { text: string; alert: boolean } {
  const { current, candidate } = provider;
  const say = (text: string, alert = false) => ({ text, alert });
  const next = candidateState(candidate);
  if (current?.status === "rejected") return next === "checking" ? say(TEXTS.checking) : say(TEXTS.rejected, true);
  if (!current) {
    if (next === "rejected") return say(TEXTS.rejected, true);
    if (next === "no_answer") return say(provider.custom ? CUSTOM_API_TEXTS.noAnswer : TEXTS.noAnswer, true);
    if (next === "checking") return say(TEXTS.checking);
    return say(way === "plan" ? TEXTS.planEmpty : tool ? TEXTS.toolEmpty : TEXTS.keyEmpty);
  }
  if (next === "rejected") return say(TEXTS.newRejected, true);
  if (next === "no_answer") return say(TEXTS.noAnswerNew, true);
  const saved = current.lastFour
    ? (way === "plan" ? TEXTS.planEndsWith : TEXTS.keyEndsWith)(current.lastFour)
    : TEXTS.keySaved;
  return say(next === "checking" ? TEXTS.checkingNew(saved) : saved);
}

/** As chaves que ainda podem mudar sozinhas. */
export function pendingCheck(providers: readonly ProviderDto[]): boolean {
  return providers.some((provider) => [provider.current, provider.candidate].some((key) => key?.status === "checking" && !key.checkFailed));
}

const signature = (key: VaultKeyDto | null) => (key ? `${key.status}:${key.checkFailed}:${key.savedAt}` : "");

/** O que mudou entre duas leituras, para o leitor de tela. */
export function serviceNews(previous: readonly Service[], next: readonly Service[]): string[] {
  const before = new Map(previous.flatMap((service) => [service.api, service.plan].flatMap((provider) => (provider ? [[provider.id, provider] as const] : []))));
  return next.flatMap((service) => [service.api, service.plan].flatMap((provider) => {
    const old = provider && before.get(provider.id);
    if (!provider || !old) return [];
    const { current, candidate } = provider;
    if (current?.status === "valid" && signature(current) !== signature(old.current)) return [TEXTS.linked(service.name)];
    const lost = current?.status === "rejected" && old.current?.status === "valid";
    const changed = signature(candidate) !== signature(old.candidate);
    if (lost || (changed && candidate?.status === "rejected")) return [TEXTS.refusedNews(service.name)];
    if (changed && candidateState(candidate) === "no_answer") return [TEXTS.noAnswerNews(service.name)];
    return [];
  }));
}

export type CurrentModel =
  | { kind: "model"; name: string; note: string }
  | { kind: "warning"; title: string; text: string };

/** O nome que o seletor dá ao modelo; fora dele (sem chave, aposentado), o que o provedor publica. */
export function modelName(
  selection: Pick<ModelSelection, "provider" | "model">, providers: readonly ProviderDto[], companies: readonly ModelCompanyDto[],
): string {
  const published = providers.find((entry) => entry.id === selection.provider)?.models.find((entry) => entry.id === selection.model);
  return findChoice(companies, selection)?.model.name ?? published?.name ?? selection.model;
}

/** O cartão "Modelo padrão" da tela Agentes, ou o aviso no lugar dele; `null` sem nada a dizer. A ordem é a de `decideModel`. */
export function currentModel(
  chosen: DefaultModelDto, providers: readonly ProviderDto[], free: FreeUsageDto | null, companies: readonly ModelCompanyDto[] = [],
): CurrentModel | null {
  const selection = chosen.default;
  if (!selection || chosen.status === "unset") {
    if (!free || free.status === "off") return null;
    if (free.status === "limited" && free.remaining <= 0) {
      return { kind: "warning", title: TEXTS.freeSpent(free.limit), text: TEXTS.freeSpentText };
    }
    const name = findChoice(companies, { provider: FREE_PROVIDER_ID, model: free.model })?.model.name ?? TEXTS.freeModel;
    return { kind: "model", name, note: TEXTS.byApp };
  }
  const services = serviceList(providers, []);
  const service = services.find((entry) => entry.api?.id === selection.provider || entry.plan?.id === selection.provider);
  const provider = providers.find((entry) => entry.id === selection.provider);
  const model = provider?.models.find((entry) => entry.id === selection.model);
  const name = modelName(selection, providers, companies);
  if (chosen.status === "missing_key") {
    return { kind: "warning", title: TEXTS.noKeyTitle(name), text: TEXTS.noKeyText(service?.of ?? "desse serviço") };
  }
  if (chosen.status === "retired") return { kind: "warning", title: TEXTS.retiredTitle(name), text: TEXTS.retiredText };
  let by = service?.plan?.id === selection.provider ? "Pelo OpenCode Go" : (service?.by ?? "Por outro serviço");
  // O computador não é um serviço da lista: o cartão diz o nome dele.
  if (isMachineProviderId(selection.provider)) by = `No computador ${provider?.name ?? "da sua lista"}`;
  const efforts = model?.efforts ?? [];
  let level = "";
  if (thinkLevel(efforts)) level = selection.effort === "none" ? PICKER_TEXTS.doesNotThink : PICKER_TEXTS.thinks;
  else if (efforts.some((effort) => effort !== "none")) {
    level = PICKER_TEXTS.level(EFFORT_LABELS[effectiveEffort(selection.effort, efforts)]);
  }
  return { kind: "model", name, note: level ? `${by}, ${level}` : by };
}
