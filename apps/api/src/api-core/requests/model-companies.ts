import { FREE_PROVIDER, MODEL_COMPANIES, type ModelCompany } from "@repo/agents/catalog";
import type { CompanyModelDto, ModelCompanyDto, ModelConnectionDto, ModelEffort, ModelProvider } from "@repo/contracts";

/**
 * As opcoes agrupadas por empresa (spec #509): cada modelo uma vez, com as conexoes que a pessoa tem para ele. Funcao pura:
 * as telas so desenham o que sai daqui, e nenhum nome de modelo e conhecido aqui.
 */

/** Um modelo como um provedor ligado o oferece. */
export interface ConnectionModel {
  id: string;
  name: string;
  efforts: readonly ModelEffort[];
  fast: boolean;
  ultracode: boolean;
  /** Da para exigir so quem nao coleta dados. */
  noDataCollection?: boolean;
  /** O id completo do modelo, quando `id` e um apelido (Claude local). */
  canonical?: string | undefined;
  /** Quem fez o modelo, quando quem o lista ja o diz (os do computador da pessoa). */
  company?: { id: string; name: string } | undefined;
  /** O modelo que o app escolheu para o uso gratis: fica na empresa que o fez, sem se juntar ao mesmo modelo que a pessoa paga. */
  apart?: boolean;
}

export interface ProviderConnections {
  provider: ModelProvider;
  /** O nome da conexao na tela. */
  name: string;
  models: readonly ConnectionModel[];
  /** O `id` do modelo padrao deste provedor. */
  defaultModel?: string;
}

/** O retrato publicado, com os provedores que a pessoa nao ligou: ele diz de quem e um modelo que um revendedor nao diz. */
export type CompanyCatalog = readonly { id: string; name: string; models: readonly { id: string; name: string }[] }[];

/** O identificador sem o prefixo do provedor, com ponto e hifen iguais: o mesmo modelo em dois provedores. */
const modelKey = (id: string) => id.slice(id.lastIndexOf("/") + 1).toLowerCase().replaceAll(".", "-");

/** O id completo de um apelido, sem a data nem o sufixo de contexto que os outros provedores nao escrevem. */
const aliasKey = (canonical: string) => modelKey(canonical.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, ""));

const directCompany = (provider: string) => MODEL_COMPANIES.find((company) => company.providers.includes(provider));

function prefixCompany(id: string): ModelCompany | undefined {
  const slash = id.indexOf("/");
  if (slash < 0) return undefined;
  const prefix = id.slice(0, slash).replace(/^~/, "").toLowerCase();
  return MODEL_COMPANIES.find((company) => company.prefixes.includes(prefix));
}

/** A empresa e o nome de cada modelo, como o catalogo inteiro os diz; o provedor direto vale sobre o que revende. */
function catalogIndex(catalog: CompanyCatalog) {
  const companies = new Map<string, ModelCompany>();
  const names = new Map<string, string>();
  for (const provider of catalog) {
    const company = directCompany(provider.id);
    if (!company) continue;
    for (const model of provider.models) {
      const key = modelKey(model.id);
      if (!companies.has(key)) companies.set(key, company);
      if (!names.has(key)) names.set(key, model.name);
    }
  }
  for (const provider of catalog) {
    for (const model of provider.models) {
      const company = prefixCompany(model.id);
      if (company && !companies.has(modelKey(model.id))) companies.set(modelKey(model.id), company);
    }
  }
  return { companies, names };
}

/** A ordem das conexoes de um modelo: o Claude local, o provedor da propria empresa, o OpenRouter e os demais. */
function connectionRank(provider: ModelProvider, companyId: string): number {
  if (provider === "claude_code") return 0;
  if (directCompany(provider)?.id === companyId) return 1;
  return provider === "openrouter" ? 2 : 3;
}

interface Entry {
  key: string;
  apart: boolean;
  connections: (ModelConnectionDto & { ownName: string })[];
}

const byName = <T extends { name: string }>(left: T, right: T) => left.name.localeCompare(right.name, "pt-BR", { numeric: true });

/** O nome que um revendedor da ao modelo, sem a empresa na frente ("Anthropic: Claude X"). */
const withoutCompany = (name: string) => name.replace(/^[^:]+:\s+/, "");

export function modelCompanies(connected: readonly ProviderConnections[], catalog: CompanyCatalog): ModelCompanyDto[] {
  const index = catalogIndex(catalog);
  const groups = new Map<string, { name: string; entries: Map<string, Entry> }>();
  const groupOf = (id: string, name: string) => {
    const group = groups.get(id) ?? { name, entries: new Map<string, Entry>() };
    groups.set(id, group);
    return group;
  };

  for (const provider of connected) {
    for (const model of provider.models) {
      const key = model.apart ? `${provider.provider}/${model.id}` : model.canonical ? aliasKey(model.canonical) : modelKey(model.id);
      const company = model.company ?? prefixCompany(model.id) ?? directCompany(provider.provider) ?? index.companies.get(key);
      const group = company ? groupOf(company.id, company.name) : groupOf(provider.provider, MODEL_COMPANIES.find((item) => item.id === provider.provider)?.name ?? provider.name);
      let entry = group.entries.get(key);
      // Dois modelos do mesmo provedor com o mesmo id sem prefixo sao dois modelos.
      if (entry?.connections.some((connection) => connection.provider === provider.provider)) entry = undefined;
      if (!entry) {
        const taken = group.entries.has(key);
        entry = { key: taken ? `${provider.provider}/${model.id}` : key, apart: Boolean(model.apart), connections: [] };
        group.entries.set(entry.key, entry);
      }
      entry.connections.push({
        provider: provider.provider,
        name: provider.name,
        model: model.id,
        efforts: [...model.efforts],
        fast: model.fast,
        ultracode: model.ultracode,
        ...(model.noDataCollection ? { noDataCollection: true as const } : {}),
        ...(model.id === provider.defaultModel ? { providerDefault: true as const } : {}),
        ownName: model.name,
      });
    }
  }

  const rank = (id: string) => {
    if (id === FREE_PROVIDER) return MODEL_COMPANIES.length + 1;
    const found = MODEL_COMPANIES.findIndex((company) => company.id === id);
    return found < 0 ? MODEL_COMPANIES.length : found;
  };
  return [...groups]
    .map(([id, group]) => ({ id, name: group.name, models: [...group.entries.values()].map((entry) => companyModel(id, entry, index.names)).sort(byName) }))
    .sort((left, right) => rank(left.id) - rank(right.id) || byName(left, right));
}

function companyModel(companyId: string, entry: Entry, names: ReadonlyMap<string, string>): CompanyModelDto {
  const connections = [...entry.connections].sort(
    (left, right) => connectionRank(left.provider, companyId) - connectionRank(right.provider, companyId) || byName(left, right),
  );
  // O Claude local escreve o nome curto: vale o de outra conexao quando ha.
  const named = connections.find((connection) => connection.provider !== "claude_code") ?? connections[0];
  const published = entry.apart ? undefined : names.get(entry.key);
  return {
    id: entry.apart ? entry.key : `${companyId}/${entry.key}`,
    name: published ?? withoutCompany(named?.ownName ?? entry.key),
    connections: connections.map(({ ownName: _ownName, ...connection }) => connection),
  };
}
