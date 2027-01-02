/**
 * A funcao unica que decide o modelo de cada chamada (spec #434, ticket #479): a escolha da conversa, depois o padrao da
 * pessoa e, numa spec seguinte (#436), o uso gratis como terceira opcao. Nao carrega o pi, o banco nem o dominio: a API e
 * o worker usam a mesma copia, e o resultado diz tambem de quem e a credencial.
 */
import { providerLabel } from "./custom-provider";
import { canRefuseDataCollection, DEFAULT_EFFORT, effectiveEffort, MODEL_EFFORTS, type ModelChoice, type ModelEffort } from "./model-catalog";

/** O Claude Code da assinatura (ADR 0037) nao passa pelo pi nem tem chave no vault: nas chamadas do pi, nao e uma escolha. */
const CLAUDE_CODE_PROVIDER = "claude_code";

/** O id que o seletor usa para o uso gratis (spec #436): uma escolha propria, distinta do OpenRouter com a chave da pessoa. */
export const FREE_PROVIDER = "free";
/** Quem atende o modelo gratis, com a chave do app. */
export const FREE_MODEL_PROVIDER = "openrouter";

/** Os `code` do erro proprio. O texto do erro da execucao comeca com `<code>: ` (`modelDecisionError`). */
export const MODEL_KEY_MISSING_CODE = "model_key_missing";
export const MODEL_KEY_REFUSED_CODE = "model_key_refused";
export const MODEL_RETIRED_CODE = "model_retired";
/** O computador que roda o modelo esta desligado (ADR 0107). O nome e o de `@repo/contracts`. */
export const MACHINE_OFFLINE_CODE = "machine_offline";

export interface DecisionProviderModel {
  id: string;
  name?: string;
  /** Os niveis de esforco que o modelo tem; vazio ou ausente, o modelo nao deixa escolher. */
  efforts?: readonly ModelEffort[];
}

/** O pedaco do retrato do catalogo que a decisao precisa (o `ProviderSnapshot` publicado satisfaz a forma). */
export interface DecisionProvider {
  id: string;
  name?: string;
  defaultModel?: string;
  models: readonly DecisionProviderModel[];
  /** O provedor e um computador da pessoa (ADR 0107): nao tem chave, e vale enquanto esta ligado. */
  machine?: { online: boolean };
}

/** Uma chave do vault como a lista a mostra. */
export interface VaultKeyLike {
  name: string;
  slot: "current" | "candidate";
  status: "checking" | "valid" | "rejected";
  savedAt: Date;
  checkedAt: Date | null;
}

/**
 * O que decide a chamada, nesta ordem: `agent` e o modelo proprio do agente que responde (spec #509), `conversation` a
 * escolha da conversa (`payload.model`), `default` o padrao da pessoa e `free` o modelo do uso gratis, quando ele esta
 * disponivel (spec #436). Uma escolha presente que nao da para usar falha: nunca se cai na seguinte, e o gratis so entra
 * quando nao ha escolha nenhuma (ou quando e ele o escolhido na conversa). O modelo do agente so sai com a chave da pessoa.
 */
export interface ModelDecisionInput {
  agent?: ModelChoice | undefined;
  conversation?: ModelChoice | undefined;
  default?: ModelChoice | undefined;
  /** Os provedores com chave aceita e em vigor (o id do provedor e o nome da chave no vault). */
  connected: readonly string[];
  /** Os provedores cuja unica chave foi recusada. */
  refused?: readonly string[];
  catalog: readonly DecisionProvider[];
  free?: { model: string } | undefined;
}

export type ModelDecisionSource = "agent" | "conversation" | "default" | "free";
/** De quem e a credencial usada: a da propria pessoa ou a do app (o uso gratis, spec #436). */
export type ModelCredentialOwner = "person" | "app";

export type ModelDecision =
  | {
      ok: true;
      choice: ModelChoice;
      source: ModelDecisionSource;
      credential: { owner: ModelCredentialOwner; provider: string };
    }
  | { ok: false; reason: "not_configured" }
  | {
      ok: false;
      reason: "missing_key" | "refused" | "retired" | "offline";
      source: ModelDecisionSource;
      choice: ModelChoice;
      providerName: string;
    };

const providerById = (catalog: readonly DecisionProvider[], id: string) => catalog.find((provider) => provider.id === id);

function freeDecision(model: string, effort: ModelEffort, source: ModelDecisionSource): ModelDecision {
  return { ok: true, choice: { provider: FREE_MODEL_PROVIDER, model, effort }, source, credential: { owner: "app", provider: FREE_MODEL_PROVIDER } };
}

/** A decisao de uma chamada. */
export function decideModel(input: ModelDecisionInput): ModelDecision {
  // O do agente nao e filtrado como o da conversa: um que as chamadas do pi nao usam falha, em vez de dar lugar ao seguinte.
  const conversation = input.agent || input.conversation?.provider === CLAUDE_CODE_PROVIDER ? undefined : input.conversation;
  if (conversation?.provider === FREE_PROVIDER) {
    if (input.free) return freeDecision(input.free.model, conversation.effort, "conversation");
    return { ok: false, reason: "retired", source: "conversation", choice: conversation, providerName: "Uso grátis" };
  }
  const choice = input.agent ?? conversation ?? input.default;
  if (!choice) return input.free ? freeDecision(input.free.model, DEFAULT_EFFORT, "free") : { ok: false, reason: "not_configured" };
  const source: ModelDecisionSource = input.agent ? "agent" : conversation ? "conversation" : "default";

  const provider = providerById(input.catalog, choice.provider);
  const failed = { ok: false, source, choice, providerName: providerLabel(choice.provider, provider?.name) } as const;
  if (!provider?.models.some((model) => model.id === choice.model)) return { ...failed, reason: "retired" };
  if (provider.machine) {
    return provider.machine.online ? { ok: true, choice, source, credential: { owner: "person", provider: provider.id } } : { ...failed, reason: "offline" };
  }
  if (!input.connected.includes(provider.id)) {
    return { ...failed, reason: input.refused?.includes(provider.id) ? "refused" : "missing_key" };
  }
  return { ok: true, choice, source, credential: { owner: "person", provider: provider.id } };
}

/** O `code` e o texto para a pessoa de uma decisao que nao deu certo (senao `undefined`). */
export function modelDecisionFailure(decision: ModelDecision): { code: string; message: string } | undefined {
  if (decision.ok) return undefined;
  if (decision.reason === "not_configured") {
    return { code: MODEL_KEY_MISSING_CODE, message: "Nenhum modelo padrão escolhido. Ligue um provedor em Configurações → Provedores." };
  }
  const { providerName, choice } = decision;
  switch (decision.reason) {
    case "missing_key":
      return { code: MODEL_KEY_MISSING_CODE, message: `Falta a chave do provedor ${providerName}. Salve a chave em Configurações → Provedores.` };
    case "refused":
      return { code: MODEL_KEY_REFUSED_CODE, message: `O provedor ${providerName} recusou a sua chave. Salve outra em Configurações → Provedores.` };
    case "offline":
      return { code: MACHINE_OFFLINE_CODE, message: `O computador ${providerName} está desligado. Abra o Candeia nele e tente de novo, ou escolha outro modelo.` };
    case "retired":
      return { code: MODEL_RETIRED_CODE, message: `O modelo ${choice.model} (${providerName}) não está mais disponível. Escolha outro em Configurações → Agentes.` };
  }
}

/** O texto do erro da execucao, `<code>: <texto>` (senao `undefined`). */
export function modelDecisionError(decision: ModelDecision): string | undefined {
  const failure = modelDecisionFailure(decision);
  return failure && `${failure.code}: ${failure.message}`;
}

/** O esforco que vale neste modelo para o pedido (`effectiveEffort`). */
function effortFor(model: DecisionProviderModel, wanted: ModelEffort): ModelEffort {
  return effectiveEffort(wanted, model.efforts ?? []);
}

/** Por que o padrao escolhido nao pode ser gravado; `undefined` quando pode. */
export function defaultModelProblem(
  choice: ModelChoice,
  input: { connected: readonly string[]; refused?: readonly string[]; catalog: readonly DecisionProvider[] },
): { code: string; message: string } | undefined {
  const failure = modelDecisionFailure(decideModel({ default: choice, ...input }));
  if (failure) return failure;
  if (choice.provider === CLAUDE_CODE_PROVIDER || !MODEL_EFFORTS.includes(choice.effort)) {
    return { code: MODEL_RETIRED_CODE, message: "Este modelo não pode ser o padrão." };
  }
  const model = providerById(input.catalog, choice.provider)?.models.find((item) => item.id === choice.model);
  if (model && effortFor(model, choice.effort) !== choice.effort) {
    return { code: "invalid_input", message: `O modelo ${choice.model} não tem este nível de esforço.` };
  }
  // O Modo rapido e o Ultracode sao do Claude local, que nao e um padrao.
  if (choice.fast) return { code: "invalid_input", message: `O modelo ${choice.model} não tem o Modo rápido.` };
  if (choice.ultracode) return { code: "invalid_input", message: `O modelo ${choice.model} não tem o Ultracode.` };
  if (choice.noDataCollection && !canRefuseDataCollection(choice.provider)) {
    return { code: "invalid_input", message: "Só o OpenRouter deixa exigir que os dados não sejam coletados." };
  }
  return undefined;
}

/**
 * Os provedores do catalogo com chave em vigor, na ordem em que as chaves foram aceitas, e os que so tem chave recusada.
 * Os servicos do vault que nao sao provedores (`composio`, `exa`...) ficam de fora.
 */
export function providerKeyStates(
  catalog: readonly DecisionProvider[],
  records: readonly VaultKeyLike[],
): { connected: string[]; refused: string[] } {
  const known = records.filter((record) => providerById(catalog, record.name));
  const acceptedAt = (record: VaultKeyLike) => (record.checkedAt ?? record.savedAt).getTime();
  const connected = known
    .filter((record) => record.slot === "current" && record.status === "valid")
    .sort((left, right) => acceptedAt(left) - acceptedAt(right) || left.name.localeCompare(right.name))
    .map((record) => record.name);
  const refused = known.filter((record) => record.status === "rejected" && !connected.includes(record.name)).map((record) => record.name);
  return { connected, refused: [...new Set(refused)] };
}

/** O primeiro provedor ligado e o modelo padrao dele: o padrao de quem ainda nao escolheu. */
export function initialDefaultModel(catalog: readonly DecisionProvider[], connectedInOrder: readonly string[]): ModelChoice | undefined {
  for (const id of connectedInOrder) {
    const provider = providerById(catalog, id);
    if (!provider) continue;
    const model = provider.models.find((item) => item.id === provider.defaultModel) ?? provider.models[0];
    if (model) return { provider: provider.id, model: model.id, effort: effortFor(model, DEFAULT_EFFORT) };
  }
  return undefined;
}

/** O estado do modelo padrao para a tela (`DefaultModelDto.status`). */
export function defaultModelStatus(input: {
  default: ModelChoice | undefined;
  connected: readonly string[];
  refused?: readonly string[];
  catalog: readonly DecisionProvider[];
}): "unset" | "ready" | "missing_key" | "retired" {
  if (!input.default) return "unset";
  const decision = decideModel(input);
  if (decision.ok) return "ready";
  if (decision.reason === "retired") return "retired";
  // O computador desligado nao perde a escolha: quem a usar le o motivo.
  if (decision.reason === "offline") return "ready";
  return decision.reason === "not_configured" ? "unset" : "missing_key";
}

/** De onde sai o estado da pessoa: o catalogo dela, as chaves no vault e o padrao guardado. */
export interface ModelStateSources {
  /** O publicado mais as APIs personalizadas da pessoa (`personCatalog`); `undefined` antes de o worker publicar. */
  catalog(userId: string): Promise<readonly DecisionProvider[] | undefined>;
  keys(userId: string): Promise<readonly VaultKeyLike[]>;
  preferences: {
    get(userId: string): Promise<ModelChoice | undefined>;
    /** Grava so quando a pessoa ainda nao tem um padrao; devolve o que ficou. */
    setIfAbsent(userId: string, choice: ModelChoice): Promise<ModelChoice>;
  };
}

export interface ModelState {
  catalog: readonly DecisionProvider[];
  connected: string[];
  refused: string[];
  default: ModelChoice | undefined;
}

/**
 * O estado da pessoa para decidir. A primeira chave de provedor ligada vira o padrao (e fica gravada) se ela ainda nao
 * escolheu: o worker chama isto ao aceitar uma chave, e quem le cobre o resto. O padrao gravado nao muda quando a chave e
 * apagada: nunca se troca de provedor sozinho.
 */
export async function readModelState(sources: ModelStateSources, userId: string): Promise<ModelState> {
  const [catalog = [], keys, stored] = await Promise.all([sources.catalog(userId), sources.keys(userId), sources.preferences.get(userId)]);
  const states = providerKeyStates(catalog, keys);
  let current = stored;
  if (!current) {
    const initial = initialDefaultModel(catalog, states.connected);
    if (initial) current = await sources.preferences.setIfAbsent(userId, initial);
  }
  return {
    catalog,
    ...states,
    default: current && {
      provider: current.provider,
      model: current.model,
      effort: current.effort,
      ...(current.fast ? { fast: true } : {}),
      ...(current.ultracode ? { ultracode: true } : {}),
      ...(current.noDataCollection ? { noDataCollection: true } : {}),
    },
  };
}
