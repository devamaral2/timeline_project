/**
 * A funcao unica que decide o modelo de cada chamada (spec #434, ticket #479): a escolha da conversa, depois o padrao
 * da pessoa e, numa spec seguinte (#436/#489), o uso gratuito como terceira opcao. Nao carrega o pi, o banco nem o
 * dominio: a API e o worker usam a mesma copia, e o resultado diz tambem de quem e a credencial.
 */
import { DEFAULT_EFFORT, type ModelChoice, type ModelEffort } from "./model-catalog";

/** Os `code` do erro da execucao. O texto comeca com `<code>: ` para a API o entregar ao cliente. */
export const MODEL_KEY_MISSING_CODE = "model_key_missing";
export const MODEL_RETIRED_CODE = "model_retired";
export const MODEL_KEY_REFUSED_CODE = "model_key_refused";

export interface DecisionProviderModel {
  id: string;
  efforts?: readonly ModelEffort[];
}

/** O pedaco do retrato do catalogo que a decisao precisa (o `ProviderSnapshot` publicado satisfaz a forma). */
export interface DecisionProvider {
  id: string;
  name?: string;
  defaultModel?: string;
  models: readonly DecisionProviderModel[];
}

/** Uma chave do vault como a lista: o nome e o estado que importam para saber quais provedores estao ligados. */
export interface VaultKeyLike {
  name: string;
  slot: "current" | "candidate";
  status: "checking" | "valid" | "rejected";
  savedAt: Date;
  checkedAt: Date | null;
}

/**
 * O que decide a chamada. `conversation` e a escolha do turno (`payload.model`), `default` o padrao da pessoa. As
 * opcoes sao independentes: um padrao presente sem chave falha em `missing_key`, nunca cai no gratuito (que entra aqui
 * como terceira opcao, depois do padrao, sem mudar esta ordem).
 */
export interface ModelDecisionInput {
  conversation?: ModelChoice | undefined;
  default?: ModelChoice | undefined;
  /** Nomes dos provedores com chave aceita e em vigor (o id do provedor e o nome da chave no vault). */
  connected: readonly string[];
  catalog: readonly DecisionProvider[];
  // #436/#489: a opcao gratuita entra aqui, depois do padrao, como terceira fonte.
}

export type ModelDecisionSource = "conversation" | "default";
/** De quem e a credencial usada. Hoje so a propria pessoa; `free` e `admin` entram com a spec #436. */
export type ModelCredentialOwner = "person";

export type ModelDecision =
  | {
      ok: true;
      choice: ModelChoice;
      source: ModelDecisionSource;
      credential: { owner: ModelCredentialOwner; provider: string };
    }
  | { ok: false; reason: "not_configured" }
  | { ok: false; reason: "missing_key"; source: ModelDecisionSource; choice: ModelChoice; providerName: string }
  | { ok: false; reason: "retired"; source: ModelDecisionSource; choice: ModelChoice; providerName: string };

function providerOf(catalog: readonly DecisionProvider[], id: string): DecisionProvider | undefined {
  return catalog.find((provider) => provider.id === id);
}

function hasModel(provider: DecisionProvider, model: string): boolean {
  return provider.models.some((item) => item.id === model);
}

/** O modelo padrao de um provedor do catalogo: o declarado nele, se existir; senao o primeiro da lista. */
export function defaultModelOfProvider(provider: DecisionProvider): string | undefined {
  if (provider.defaultModel && hasModel(provider, provider.defaultModel)) return provider.defaultModel;
  return provider.models[0]?.id;
}

/**
 * Os provedores com chave em vigor, na ordem em que as chaves foram aceitas (a primeira ligada vira o padrao, se a
 * pessoa ainda nao escolheu). So entra quem esta no catalogo: `composio`, `exa` e os outros servicos ficam de fora.
 */
export function connectedProviderIds(catalog: readonly DecisionProvider[], records: readonly VaultKeyLike[]): string[] {
  const known = new Set(catalog.map((provider) => provider.id));
  return records
    .filter((record) => record.slot === "current" && record.status === "valid" && known.has(record.name))
    .sort((left, right) => {
      const leftAt = (left.checkedAt ?? left.savedAt).getTime();
      const rightAt = (right.checkedAt ?? right.savedAt).getTime();
      return leftAt - rightAt || left.name.localeCompare(right.name, "pt-BR");
    })
    .map((record) => record.name);
}

/** O primeiro provedor ligado e o modelo padrao dele, com o esforco padrao: o padrao inicial de quem ainda nao escolheu. */
export function initialDefaultModel(
  catalog: readonly DecisionProvider[],
  connectedInOrder: readonly string[],
): ModelChoice | undefined {
  for (const id of connectedInOrder) {
    const provider = providerOf(catalog, id);
    const model = provider && defaultModelOfProvider(provider);
    if (provider && model) return { provider: provider.id, model, effort: DEFAULT_EFFORT };
  }
  return undefined;
}

/** A decisao de uma chamada: escolha da conversa, senao o padrao da pessoa; sem chave ou fora do catalogo, ela falha. */
export function decideModel(input: ModelDecisionInput): ModelDecision {
  const conversation = input.conversation;
  const source: ModelDecisionSource | undefined = conversation ? "conversation" : input.default ? "default" : undefined;
  const choice = conversation ?? input.default;
  if (!source || !choice) return { ok: false, reason: "not_configured" };

  const provider = providerOf(input.catalog, choice.provider);
  const providerName = provider?.name ?? choice.provider;
  if (!provider || !hasModel(provider, choice.model)) {
    return { ok: false, reason: "retired", source, choice, providerName };
  }
  if (!input.connected.includes(provider.id)) {
    return { ok: false, reason: "missing_key", source, choice, providerName };
  }
  return { ok: true, choice, source, credential: { owner: "person", provider: provider.id } };
}

/** O `code` e o texto para a pessoa de uma decisao que nao deu certo (senao `undefined`). */
export function modelDecisionFailure(decision: ModelDecision): { code: string; message: string } | undefined {
  if (decision.ok) return undefined;
  if (decision.reason === "not_configured") {
    return {
      code: MODEL_KEY_MISSING_CODE,
      message: "Nenhum modelo padrão escolhido. Escolha um em Configurações → Provedores.",
    };
  }
  if (decision.reason === "missing_key") {
    return {
      code: MODEL_KEY_MISSING_CODE,
      message: `A chave do provedor ${decision.providerName} não está em vigor no Vault. Salve a chave em Configurações → Provedores.`,
    };
  }
  return {
    code: MODEL_RETIRED_CODE,
    message: `O modelo ${decision.choice.model} do provedor ${decision.providerName} não está mais disponível. Escolha outro em Configurações → Provedores.`,
  };
}

/** O estado do modelo padrao para a tela (`DefaultModelDto.status`): `unset` sem escolha, `ready`, `missing_key` ou `retired`. */
export function defaultModelStatus(input: {
  default: ModelChoice | undefined;
  connected: readonly string[];
  catalog: readonly DecisionProvider[];
}): "unset" | "ready" | "missing_key" | "retired" {
  if (!input.default) return "unset";
  const decision = decideModel({ default: input.default, connected: input.connected, catalog: input.catalog });
  if (decision.ok) return "ready";
  if (decision.reason === "not_configured") return "unset";
  return decision.reason;
}
