import {
  effectiveEffort, type FreeUsageDto, type ModelEffort, type ModelOptionDto, type ModelOptionsDto, type ModelProvider,
  type ModelSelection,
} from "@repo/contracts";
import {
  ADMIN_ONLY_MODEL_CODE, ADMIN_ONLY_MODEL_MESSAGE, canRefuseDataCollection, CatalogModelLists as SharedModelLists, DEFAULT_EFFORT, FREE_MODEL_PROVIDER, FREE_PROVIDER, type FreeUsageSettings, MODEL_RETIRED_CODE,
  type ModelStateSources, providerLabel, readModelState, type CatalogHttp,
} from "@repo/agents/catalog";
import { CLAUDE_CODE_DEFAULT_MODEL, claudeCodeEnabled, claudeCodeOwner, claudeCodeProbe, type ClaudeCodeStatusSource } from "@repo/claude-code";
import { getServerEnv, type ServerEnv } from "../../config/env";
import { type ConnectionModel, modelCompanies, type ProviderConnections } from "./model-companies";

/**
 * Os modelos que o chat aceita e o seletor oferece (spec #434, #479): os provedores do catalogo publicado pelo worker que a
 * pessoa ligou com a propria chave, e o Claude Code da assinatura por cima, com a lista que o proprio `claude` anuncia
 * (ADR 0037): sem ele com login, o provedor nao aparece.
 */
const CLAUDE_CODE_NAME = "Claude (local)";
/** O nome dele nas opcoes agrupadas (spec #509), onde e uma conexao de um modelo da Anthropic. */
const CLAUDE_CODE_CONNECTION = "Claude (local)";

/** O pedaco do catalogo da pessoa (o publicado e as APIs personalizadas dela, ADR 0098) que as rotas do chat leem. */
export type PublishedProviders = readonly {
  id: string;
  name: string;
  defaultModel?: string;
  models: readonly { id: string; name: string; efforts?: readonly ModelEffort[]; company?: { id: string; name: string } }[];
  /** So num computador da pessoa (ADR 0107): se ele esta ligado. */
  machine?: { online: boolean };
}[];

/** Um provedor ligado, com os modelos dele e o que ele marca quando e escolhido. */
export interface OfferedModels {
  id: ModelProvider;
  /** "Anthropic", "OpenAI", "OpenRouter". */
  name: string;
  models: ModelOptionDto[];
  defaultModel: string;
}

/** Os provedores que a pessoa ligou, com os modelos, o modelo padrao dela e o catalogo publicado inteiro. */
export interface PersonProviders {
  providers: OfferedModels[];
  default?: ModelSelection | undefined;
  published?: PublishedProviders | undefined;
}

/** O que se pode escolher num modelo de uma conexao. */
interface ModelChoices {
  efforts?: readonly ModelEffort[] | undefined;
  fast?: boolean | undefined;
  ultracode?: boolean | undefined;
  noDataCollection?: boolean | undefined;
  company?: { id: string; name: string } | undefined;
}

/** Um modelo de uma lista, com o que se pode escolher nele quando quem o lista o diz (o Claude Code). */
export type ListedModel = ModelOptionDto & ModelChoices & { resolved?: string | undefined };

/** Os computadores da pessoa que dao para usar agora: ligados e com modelo baixado. */
const onlineMachines = (published: PublishedProviders): string[] =>
  published.filter((provider) => provider.machine?.online && provider.models.length > 0).map((provider) => provider.id);

const publishedModel = (published: PublishedProviders | undefined, provider: string, model: string) =>
  published?.find((item) => item.id === provider)?.models.find((item) => item.id === model);
const publishedEfforts = (published: PublishedProviders | undefined, provider: string, model: string) =>
  publishedModel(published, provider, model)?.efforts ?? [];

export async function personProviders(
  userId: string,
  sources: Omit<ModelStateSources, "catalog"> & { catalog(userId: string): Promise<PublishedProviders | undefined> },
): Promise<PersonProviders> {
  const [published = [], state] = await Promise.all([sources.catalog(userId), readModelState(sources, userId)]);
  const providers = [...state.connected, ...onlineMachines(published)].flatMap((id) => {
    const provider = published.find((item) => item.id === id);
    if (!provider) return [];
    const models = provider.models.map((model) => ({ id: model.id, name: model.name }));
    return [{ id, name: provider.name, defaultModel: provider.defaultModel ?? models[0]?.id ?? "", models }];
  });
  return { providers, default: state.default, published };
}

/** De onde vem a lista de modelos de cada provedor. */
export interface ModelLists {
  models(provider: ModelProvider): Promise<ListedModel[]>;
}

/** O catalogo compartilhado, mais o Claude Code da assinatura, que e do `claude` desta maquina. */
export class CatalogModelLists implements ModelLists {
  private readonly shared: SharedModelLists;

  constructor(
    request: typeof fetch = fetch,
    clock: () => number = Date.now,
    private readonly claudeCode: ClaudeCodeStatusSource = claudeCodeProbe,
  ) {
    this.shared = new SharedModelLists(request as CatalogHttp, clock);
  }

  async models(provider: ModelProvider): Promise<ListedModel[]> {
    if (provider !== "claude_code") return this.shared.models(provider);
    const status = await this.claudeCode.status();
    return status.available ? status.models.map((model) => ({ ...model })) : [];
  }
}

const sharedLists = new CatalogModelLists();

/** O nome do provedor gratis no seletor e o do modelo dele enquanto o catalogo publicado nao o conhece. */
const FREE_PROVIDER_NAME = "Grátis";
const FREE_MODEL_NAME = "Modelo grátis";

/**
 * O provedor `free` das opcoes, so com o modelo do app; `undefined` sem o uso gratis ou sem saldo (o administrador nao tem limite,
 * entao sempre ha). O administrador nao ve aqui os outros modelos do OpenRouter: a lista so tem o que a pessoa ligou.
 */
function freeProvider(usage: FreeUsageDto, published: PublishedProviders | undefined): OfferedModels | undefined {
  if (usage.status === "off" || (usage.status === "limited" && usage.remaining <= 0)) return undefined;
  const name = published?.find((provider) => provider.id === FREE_MODEL_PROVIDER)?.models.find((model) => model.id === usage.model)?.name;
  return { id: FREE_PROVIDER, name: FREE_PROVIDER_NAME, defaultModel: usage.model, models: [{ id: usage.model, name: name ?? FREE_MODEL_NAME }] };
}

/** Aqui toda conexao diz o modelo padrao dela. */
type DefaultedConnections = ProviderConnections & { defaultModel: string };

/**
 * `GET /api/requests/model/options`; `undefined` sem nenhum provedor. O Claude Code da assinatura so entra para o dono da
 * maquina (ADR 0037), e a lista dele, que abre o `claude`, nem e consultada para os outros. A escolha padrao e a da pessoa
 * quando ela da para usar; senao, o primeiro provedor ligado, e a dela vai em `unavailableDefault` (o web nao troca de
 * provedor em silencio, spec #434). O modelo gratis (spec #436) e o ultimo provedor, enquanto ha saldo, e e o padrao de quem
 * ainda nao tem nenhum (a mesma ordem de `decideModel`); `free` diz quanto resta.
 */
export async function modelOptions(
  person: PersonProviders,
  viewer: string,
  env: ServerEnv = getServerEnv(),
  lists: ModelLists = sharedLists,
  free?: FreeUsageDto,
): Promise<ModelOptionsDto | undefined> {
  const connections: DefaultedConnections[] = person.providers.map(({ id, name, defaultModel, models }) => ({
    provider: id,
    name,
    defaultModel,
    models: models.map((model) => connectionModel(model, {
      efforts: publishedEfforts(person.published, id, model.id),
      noDataCollection: canRefuseDataCollection(id),
      company: publishedModel(person.published, id, model.id)?.company,
    })),
  }));
  if (claudeCodeEnabled(env) && viewer === (await claudeCodeOwner(env))) {
    const models = await lists.models("claude_code");
    // Um provedor sem modelo nenhum (o Claude Code sem login) nao entra no seletor.
    if (models.length > 0) {
      const defaultModel = models.some((model) => model.id === CLAUDE_CODE_DEFAULT_MODEL) ? CLAUDE_CODE_DEFAULT_MODEL : (models[0]?.id ?? CLAUDE_CODE_DEFAULT_MODEL);
      connections.push({ provider: "claude_code", name: CLAUDE_CODE_CONNECTION, defaultModel, models: models.map(claudeCodeConnectionModel) });
    }
  }
  const freeEntry = free && freeProvider(free, person.published);
  const freeConnection: DefaultedConnections | undefined = freeEntry && {
    provider: FREE_PROVIDER,
    name: FREE_PROVIDER_NAME,
    defaultModel: freeEntry.defaultModel,
    models: freeEntry.models.map((model) => ({
      ...connectionModel(model, { efforts: publishedEfforts(person.published, FREE_MODEL_PROVIDER, model.id) }),
      apart: true,
    })),
  };
  if (freeConnection) connections.push(freeConnection);
  const first = connections[0];
  if (!first) return undefined;
  const chosen = person.default;
  const usable = chosen && connections.find((item) => item.provider === chosen.provider)?.models.some((model) => model.id === chosen.model);
  // Sem padrao nenhum, o gratis (se ha) e o que vale; com um padrao que nao da para usar, o primeiro provedor ligado.
  const initial = (!chosen && freeConnection) || first;
  const initialEfforts = initial.models.find((model) => model.id === initial.defaultModel)?.efforts ?? [];
  return {
    companies: modelCompanies(connections, person.published ?? []),
    default: usable ? chosen : { provider: initial.provider, model: initial.defaultModel, effort: effectiveEffort(DEFAULT_EFFORT, initialEfforts) },
    ...(chosen && !usable ? { unavailableDefault: chosen } : {}),
    ...(free && free.status !== "off" ? { free } : {}),
  };
}

const connectionModel = ({ id, name }: ModelOptionDto, { efforts = [], fast = false, ultracode = false, noDataCollection = false, company }: ModelChoices): ConnectionModel => ({
  id, name, efforts, fast, ultracode, noDataCollection, ...(company ? { company } : {}),
});

/** Um modelo do Claude local na conexao: o id completo junta o apelido ao mesmo modelo das outras conexoes. */
function claudeCodeConnectionModel({ resolved, ...model }: ListedModel): ConnectionModel {
  // O padrao do proprio claude e uma escolha a parte: nao se junta ao modelo que ele atende hoje.
  if (model.id === CLAUDE_CODE_DEFAULT_MODEL) return connectionModel({ id: model.id, name: `Padrão do ${CLAUDE_CODE_CONNECTION}` }, model);
  return { ...connectionModel(model, model), canonical: resolved };
}

/** Por que o nivel ou uma das chaves nao vale neste modelo; `undefined` quando vale. Um modelo sem niveis aceita qualquer um. */
function choiceProblem({ model, effort, fast, ultracode, noDataCollection }: ModelSelection, accepted: ModelChoices): SelectionProblem | undefined {
  const problem = (message: string) => ({ code: "invalid_input", message });
  if (accepted.efforts?.length && !accepted.efforts.includes(effort)) return problem(`O modelo ${model} não tem este nível de esforço.`);
  if (fast && !accepted.fast) return problem(`O modelo ${model} não tem o Modo rápido nesta conexão.`);
  if (ultracode && !accepted.ultracode) return problem(`O modelo ${model} não tem o Ultracode nesta conexão.`);
  if (noDataCollection && !accepted.noDataCollection) return problem("Esta conexão não deixa exigir que os dados não sejam coletados.");
  return undefined;
}

/** Por que uma escolha do Claude Code da assinatura nao vale; `undefined` quando vale. */
export async function claudeCodeSelectionProblem(
  selection: ModelSelection,
  env: ServerEnv = getServerEnv(),
  lists: ModelLists = sharedLists,
): Promise<string | undefined> {
  if (!claudeCodeEnabled(env)) return `O provedor ${selection.provider} não está ligado neste ambiente.`;
  const models = await lists.models("claude_code");
  if (models.length === 0) return `O provedor ${selection.provider} não está ligado neste ambiente.`;
  if (!models.some((model) => model.id === selection.model)) return `O modelo ${selection.model} não está na lista de ${CLAUDE_CODE_NAME}.`;
  return undefined;
}

/** Por que uma escolha nao vale: o texto, o `code` quando a tela o trata e o status quando nao e o `400` do pedido mal formado. */
export interface SelectionProblem {
  message: string;
  code?: string;
  status?: number;
}

/**
 * Por que a escolha de uma mensagem do chat nao vale; `undefined` quando vale. Do catalogo, so se confere que o modelo
 * existe: sem a chave da pessoa a execucao falha com o erro proprio, que a tela transforma em atalho. Antes de o worker
 * publicar o catalogo, quem decide e ele. `admin`: a pessoa e administradora, como o auth disse neste pedido (#492). `free`: a
 * oferta do uso gratis que o worker gravou no `agents.db` (ADR 0071); `undefined`, nao ha uso gratis.
 */
export async function chatSelectionProblem(
  selection: ModelSelection,
  published: PublishedProviders | undefined,
  env: ServerEnv = getServerEnv(),
  lists: ModelLists = sharedLists,
  { admin = false, free }: { admin?: boolean; free?: FreeUsageSettings | undefined } = {},
): Promise<SelectionProblem | undefined> {
  // A escolha do uso gratis (spec #436) vale quando ele esta ligado neste ambiente, e so para o modelo dele; outro modelo do
  // OpenRouter com a chave do app e so do administrador, e so um que o provedor lista (#492).
  const freeChoices = () => choiceProblem(selection, { efforts: publishedEfforts(published, FREE_MODEL_PROVIDER, selection.model) });
  if (selection.provider === FREE_PROVIDER) {
    if (!free) return { code: MODEL_RETIRED_CODE, message: "Este modelo grátis não está disponível." };
    if (free.model === selection.model) return freeChoices();
    if (!admin) return { status: 403, code: ADMIN_ONLY_MODEL_CODE, message: ADMIN_ONLY_MODEL_MESSAGE };
    const router = published?.find((item) => item.id === FREE_MODEL_PROVIDER);
    return router?.models.some((model) => model.id === selection.model)
      ? freeChoices()
      : { code: MODEL_RETIRED_CODE, message: `O modelo ${selection.model} não está na lista do OpenRouter.` };
  }
  if (selection.provider === "claude_code") {
    const message = await claudeCodeSelectionProblem(selection, env, lists);
    if (message) return { message };
    const row = (await lists.models("claude_code")).find((model) => model.id === selection.model);
    return choiceProblem(selection, row ?? {});
  }
  const provider = published?.find((item) => item.id === selection.provider);
  const found = provider?.models.find((model) => model.id === selection.model);
  // Sem o catalogo publicado nao ha niveis para conferir, mas as chaves seguem sendo so de quem as tem.
  if (!published || found) return choiceProblem(selection, { efforts: found?.efforts ?? [], noDataCollection: canRefuseDataCollection(selection.provider) });
  return {
    code: MODEL_RETIRED_CODE,
    message: provider ? `O modelo ${selection.model} não está na lista de ${provider.name}.` : `O provedor ${providerLabel(selection.provider)} não está disponível.`,
  };
}

/**
 * A escolha de um pedido de edicao: a mesma do chat, tambem o uso gratis (#491: cada edicao por IA conta um pedido, e a
 * reserva e a mesma). Sem isto a barra de edicao de quem so tem o gratis nao enviaria nada.
 */
export async function editSelectionProblem(
  selection: ModelSelection,
  published: PublishedProviders | undefined,
  env: ServerEnv = getServerEnv(),
  lists: ModelLists = sharedLists,
  options: { admin?: boolean; free?: FreeUsageSettings | undefined } = {},
): Promise<SelectionProblem | undefined> {
  return chatSelectionProblem(selection, published, env, lists, options);
}
