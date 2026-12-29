import type { ComposioKeyFormDto, ComposioToolDto, ComposioToolkitDto } from "@repo/contracts";
import {
  type ComposioAccount,
  type ComposioToolkitDetails,
  ConnectionRejectedError,
  type ConnectionStart,
  type ConnectionsGateway,
  type ExternalToolExecutor,
} from "./gateway";
import { composioHttpStatus } from "./http-status";
import {
  classifyToolAccess,
  extractToolParams,
  isToolEnabledInChat,
  sanitizeHttpUrl,
  sortComposioTools,
  toolkitDocLinksOf,
} from "./tool-metadata";

type Composio = import("@composio/core", { with: { "resolution-mode": "import" } }).Composio;

/** Um campo que o servico pede, como o `toolkits.get` do SDK o descreve. */
interface RawAuthField {
  name: string;
  displayName?: string | null;
  description?: string | null;
  required?: boolean;
  default?: string | null;
  isSecret?: boolean;
  userVisible?: boolean;
}

interface RawAuthFieldGroup {
  required?: RawAuthField[] | null;
  optional?: RawAuthField[] | null;
}

interface RawAuthConfigDetail {
  mode?: string | null;
  authHintUrl?: string | null;
  fields?: { authConfigCreation?: RawAuthFieldGroup | null; connectedAccountInitiation?: RawAuthFieldGroup | null } | null;
}

interface RawToolkit {
  slug: string;
  name: string;
  no_auth?: boolean;
  meta?: {
    logo?: string | null;
    description?: string | null;
    appUrl?: string | null;
    toolsCount?: number | null;
    categories?: Array<{ slug?: string | null; name?: string | null }> | null;
  } | null;
  composioManagedAuthSchemes?: string[] | null;
  authConfigDetails?: RawAuthConfigDetail[] | null;
}

/** Uma ferramenta como o `tools.list` da API REST devolve (snake_case, sem a transformacao do SDK). */
interface RawTool {
  slug: string;
  name?: string | null;
  description?: string | null;
  tags?: string[] | null;
  input_parameters?: unknown;
  annotations?: { readOnlyHint?: boolean | null; destructiveHint?: boolean | null } | null;
}

/**
 * Quanto tempo o detalhe e as ferramentas de um servico ficam guardados no processo. Sao do catalogo do projeto do Composio
 * de cada pessoa e mudam pouco; sem isso cada abertura do detalhe do GitHub trazia 1.300 ferramentas do Composio.
 */
export const CATALOG_CACHE_TTL_MS = 60 * 60 * 1000;
/** Cada pagina de ferramentas espera no maximo isto, com uma nova tentativa; o padrao do cliente e 1 min com duas. */
const TOOLS_REQUEST_OPTIONS = { timeout: 20_000, maxRetries: 1 } as const;

/** O maior `limit` que a API aceita por pagina de ferramentas. */
const TOOLS_PAGE_SIZE = 1000;
/** Teto de paginas por servico: 20 mil ferramentas, muito acima do maior toolkit. */
const MAX_TOOL_PAGES = 20;

function toToolkit(raw: RawToolkit): ComposioToolkitDto {
  return { slug: raw.slug, name: raw.name, logo: raw.meta?.logo || null, description: raw.meta?.description || null };
}

const API_KEY_SCHEME = "API_KEY";
/** Os nomes que o Composio da ao campo da chave em si; os outros campos (subdominio, regiao) saem com o nome dele. */
const API_KEY_FIELDS: ReadonlySet<string> = new Set(["api_key", "generic_api_key"]);
/** Os esquemas em que a pessoa autoriza numa pagina, pelo Connect Link. */
const LOGIN_SCHEMES: ReadonlySet<string> = new Set(["OAUTH1", "OAUTH2", "DCR_OAUTH", "COMPOSIO_LINK"]);

/**
 * O que pedir para ligar o servico por chave de API. `null`: ele nao aceita chave, ou a configuracao dele no Composio pede
 * dados que so quem tem o app do servico conhece.
 */
function toKeyForm(raw: RawToolkit): ComposioKeyFormDto | null {
  const detail = raw.authConfigDetails?.find((each) => each.mode?.trim().toUpperCase() === API_KEY_SCHEME);
  if (!detail || (detail.fields?.authConfigCreation?.required?.length ?? 0) > 0) return null;
  const group = detail.fields?.connectedAccountInitiation;
  const fields = [
    ...(group?.required ?? []).map((field) => ({ field, required: true })),
    ...(group?.optional ?? []).map((field) => ({ field, required: false })),
  ]
    // O que o Composio nao mostra a quem liga a conta tem um valor padrao que ele mesmo aplica.
    .filter(({ field }) => field.userVisible !== false)
    .map(({ field, required }) => ({
      name: field.name,
      label: API_KEY_FIELDS.has(field.name) ? "Chave de API" : field.displayName?.trim() || field.name,
      description: field.description?.trim() || null,
      required: required && !field.default,
      // Sem a marca do Composio, o campo da chave e segredo e os outros aparecem enquanto a pessoa digita.
      secret: field.isSecret ?? API_KEY_FIELDS.has(field.name),
      defaultValue: field.default?.trim() || null,
    }));
  return fields.length > 0 ? { fields, helpUrl: sanitizeHttpUrl(detail.authHintUrl) } : null;
}

function toToolkitDetails(raw: RawToolkit, fallbackSlug: string): ComposioToolkitDetails {
  const slug = raw.slug || fallbackSlug;
  const categories = (raw.meta?.categories ?? [])
    .map((category) => category.name?.trim() || category.slug?.trim() || "")
    .filter(Boolean);
  const authSchemes = [...new Set([
    ...(raw.authConfigDetails?.map((detail) => detail.mode?.trim() ?? "") ?? []),
    ...(raw.composioManagedAuthSchemes?.map((scheme) => scheme.trim()) ?? []),
  ])].filter((scheme) => scheme.length > 0 && scheme.toUpperCase() !== "NO_AUTH");
  const managedLogin = (raw.composioManagedAuthSchemes ?? []).some((scheme) => LOGIN_SCHEMES.has(scheme.trim().toUpperCase()));

  return {
    slug,
    name: raw.name,
    logo: raw.meta?.logo || null,
    description: raw.meta?.description || null,
    categories,
    authSchemes,
    toolsCount: typeof raw.meta?.toolsCount === "number" ? raw.meta.toolsCount : null,
    docs: toolkitDocLinksOf(slug, raw.meta?.appUrl),
    managedLogin,
    keyForm: managedLogin ? null : toKeyForm(raw),
  };
}

function isToolkitNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown; status?: unknown; cause?: unknown };
  if (candidate.name === "ComposioToolkitNotFoundError" || candidate.code === "TOOLKIT_NOT_FOUND") return true;
  if (candidate.status === 404) return true;
  if (candidate.cause && typeof candidate.cause === "object") {
    return (candidate.cause as { status?: unknown }).status === 404;
  }
  return false;
}

function createLazyComposioClient(apiKey: string): () => Promise<Composio> {
  let sdk: Promise<Composio> | undefined;
  return () => {
    // Sem telemetria e sem a consulta de versao no npm. A telemetria do SDK e global ao processo: ligada por um cliente, ela
    // enviaria a mensagem de erro dos outros, que pode repetir a chave de uma pessoa.
    sdk ??= import("@composio/core").then(({ Composio }) => new Composio({ apiKey, allowTracking: false, disableVersionCheck: true }));
    return sdk;
  };
}

type AuthConfig = Awaited<ReturnType<Composio["authConfigs"]["list"]>>["items"][number];

/** A configuracao ligada, ou a primeira quando nenhuma esta. */
function inUse(configs: readonly AuthConfig[]): AuthConfig | undefined {
  return configs.find((config) => config.status === "ENABLED") ?? configs[0];
}

export interface ComposioConnectionsGatewayOptions {
  /** O relogio do cache do catalogo; os testes passam um controlado. */
  now?: () => number;
  catalogCacheTtlMs?: number;
  /**
   * Onde o catalogo fica guardado. Cada pessoa tem o seu (#476): o gateway nasce a cada pedido com a chave dela, e o cache,
   * que so guarda o que o Composio devolveu, sobrevive a ele. Sem ele, o cache e do proprio gateway.
   */
  cache?: CatalogCache;
}

interface CatalogEntry {
  value: unknown;
  expiresAt: number;
}

export interface CatalogCache {
  entries: Map<string, CatalogEntry>;
  inFlight: Map<string, Promise<unknown>>;
}

export function createCatalogCache(): CatalogCache {
  return { entries: new Map(), inFlight: new Map() };
}

/** O adaptador de conexoes e catalogo sobre o SDK `@composio/core`, carregado so quando a chave existe. */
export class ComposioConnectionsGateway implements ConnectionsGateway {
  private readonly composio: () => Promise<Composio>;
  private readonly now: () => number;
  private readonly catalogCacheTtlMs: number;
  private readonly catalog: CatalogCache["entries"];
  private readonly catalogInFlight: CatalogCache["inFlight"];

  constructor(apiKey: string, options: ComposioConnectionsGatewayOptions = {}) {
    this.composio = createLazyComposioClient(apiKey);
    this.now = options.now ?? Date.now;
    this.catalogCacheTtlMs = options.catalogCacheTtlMs ?? CATALOG_CACHE_TTL_MS;
    const cache = options.cache ?? createCatalogCache();
    this.catalog = cache.entries;
    this.catalogInFlight = cache.inFlight;
  }

  /**
   * O valor guardado enquanto vale; vencido, busca de novo, e pedidos ao mesmo tempo dividem a mesma busca. Se a busca
   * falha e ha um valor vencido, ele serve no lugar do erro: o catalogo de uma hora atras e melhor que a tela vazia.
   */
  private async cachedCatalog<T>(key: string, load: () => Promise<T>): Promise<T> {
    const entry = this.catalog.get(key);
    if (entry && entry.expiresAt > this.now()) return entry.value as T;
    const pending = this.catalogInFlight.get(key);
    if (pending) return pending as Promise<T>;
    const request = load()
      .then((value) => {
        this.catalog.set(key, { value, expiresAt: this.now() + this.catalogCacheTtlMs });
        return value;
      })
      .catch((error: unknown) => {
        // Uma chave recusada nao e uma falha passageira: nada de servir o catalogo dela.
        if (entry && composioHttpStatus(error) !== 401) return entry.value as T;
        throw error;
      })
      .finally(() => {
        this.catalogInFlight.delete(key);
      });
    this.catalogInFlight.set(key, request);
    return request;
  }

  async searchToolkits(query: string, limit: number): Promise<ComposioToolkitDto[]> {
    const composio = await this.composio();
    // O `toolkits.get` do SDK nao repassa a busca: o cliente da API REST a aceita.
    const page = await composio.getClient().toolkits.list({
      ...(query ? { search: query } : {}),
      sort_by: "usage",
      limit,
    });
    // Servicos sem autenticacao (como o proprio `composio`) nao tem o que conectar: o Composio recusa criar a auth config.
    return (page.items as RawToolkit[]).filter((raw) => raw.no_auth !== true).map(toToolkit);
  }

  async toolkitsBySlug(slugs: readonly string[]): Promise<ComposioToolkitDto[]> {
    if (slugs.length === 0) return [];
    const composio = await this.composio();
    const found = await composio.toolkits.getMany([...slugs]);
    return (found as RawToolkit[]).map(toToolkit);
  }

  async getToolkit(slug: string): Promise<ComposioToolkitDetails | null> {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return null;
    return this.cachedCatalog(`toolkit:${normalized}`, () => this.fetchToolkit(normalized));
  }

  private async fetchToolkit(normalized: string): Promise<ComposioToolkitDetails | null> {
    const composio = await this.composio();
    try {
      const raw = (await composio.toolkits.get(normalized)) as RawToolkit;
      if (raw.no_auth === true) return null;
      const details = toToolkitDetails(raw, normalized);
      // O `toolkits.get` do SDK 0.35 nao repassa o `no_auth`: servico sem esquema de autenticacao (como `composio` ou
      // `hackernews`) nao tem o que conectar, entao o detalhe direto tambem diz que nao existe, como o catalogo.
      return details.authSchemes.length > 0 ? details : null;
    } catch (error) {
      if (isToolkitNotFoundError(error)) return null;
      throw error;
    }
  }

  async listTools(slug: string): Promise<ComposioToolDto[]> {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return [];
    return this.cachedCatalog(`tools:${normalized}`, () => this.fetchTools(normalized));
  }

  private async fetchTools(normalized: string): Promise<ComposioToolDto[]> {
    const composio = await this.composio();
    try {
      // O `getRawComposioTools` do SDK faz uma chamada so, e a API corta em 1000 por pagina (o GitHub tem mais de 1300):
      // o cliente REST segue o `next_cursor` ate o fim, com um teto de paginas contra um cursor que nao acaba.
      const rawTools: RawTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_TOOL_PAGES; page++) {
        const response = (await composio.getClient().tools.list({
          toolkit_slug: normalized,
          toolkit_versions: "latest",
          limit: TOOLS_PAGE_SIZE,
          ...(cursor ? { cursor } : {}),
        }, TOOLS_REQUEST_OPTIONS)) as unknown as { items?: RawTool[] | null; next_cursor?: string | null };
        rawTools.push(...(response.items ?? []));
        cursor = response.next_cursor ?? undefined;
        if (!cursor) break;
      }
      const mapped: ComposioToolDto[] = rawTools.map((raw) => ({
        slug: raw.slug,
        name: raw.name?.trim() || raw.slug,
        description: raw.description?.trim() ?? "",
        access: classifyToolAccess({ slug: raw.slug, name: raw.name, tags: raw.tags, annotations: raw.annotations }),
        enabledInChat: isToolEnabledInChat(raw.slug),
        params: extractToolParams(raw.input_parameters),
      }));
      return sortComposioTools(mapped);
    } catch (error) {
      if (isToolkitNotFoundError(error)) return [];
      throw error;
    }
  }

  /** Todas as contas do projeto da chave, que e da pessoa: as ligadas por aqui e as ligadas no painel do Composio (ADR 0049). */
  async listAccounts(): Promise<ComposioAccount[]> {
    const composio = await this.composio();
    const accounts: ComposioAccount[] = [];
    let cursor: string | undefined;
    do {
      const page = await composio.connectedAccounts.list({ limit: 100, ...(cursor ? { cursor } : {}) });
      for (const item of page.items) {
        accounts.push({ id: item.id, toolkitSlug: item.toolkit.slug, status: item.status, alias: item.alias ?? null, createdAt: item.createdAt });
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return accounts;
  }

  async startConnection(userId: string, toolkit: string, callbackUrl?: string): Promise<ConnectionStart> {
    const composio = await this.composio();
    const [details, existing] = await Promise.all([this.getToolkit(toolkit), composio.authConfigs.list({ toolkit })]);
    // O login vem primeiro: o do Composio ou o de um app que a propria pessoa cadastrou no painel dele.
    const login = inUse(existing.items.filter((config) => !config.authScheme || LOGIN_SCHEMES.has(config.authScheme)));
    if (!login && details?.keyForm) return { kind: "key", form: details.keyForm };
    const chosen = login ?? (details?.managedLogin ? undefined : inUse(existing.items));
    const authConfigId = chosen ? await this.withToolRouter(chosen) : await this.createManagedConfig(toolkit);
    // `allowMultiple`: reconectar uma conta vencida abre outra; a antiga sai pelo "Desconectar".
    const request = await composio.connectedAccounts.link(userId, authConfigId, { ...(callbackUrl ? { callbackUrl } : {}), allowMultiple: true });
    if (!request.redirectUrl) throw new Error(`O Composio nao devolveu o Connect Link de ${toolkit}`);
    return { kind: "login", redirectUrl: request.redirectUrl };
  }

  async connectWithKey(userId: string, toolkit: string, credentials: Readonly<Record<string, string>>): Promise<void> {
    const composio = await this.composio();
    const details = await this.getToolkit(toolkit);
    if (!details?.keyForm) throw new ConnectionRejectedError(`${toolkit} nao se liga por chave de API`);
    // So os campos que o servico declara, para nenhum nome a mais mexer no estado da conta.
    const values: Record<string, string> = {};
    for (const field of details.keyForm.fields) {
      const value = (Object.hasOwn(credentials, field.name) ? credentials[field.name]?.trim() : "") || field.defaultValue;
      if (value) values[field.name] = value;
      else if (field.required) throw new ConnectionRejectedError(`falta o campo ${field.name} de ${toolkit}`);
    }
    // Esta ida ao Composio confere a chave da pessoa: dai em diante, uma recusa e dos dados do servico.
    const existing = await composio.authConfigs.list({ toolkit });
    const chosen = existing.items.find((config) => config.authScheme === API_KEY_SCHEME && config.status === "ENABLED");
    const authConfigId = chosen ? await this.withToolRouter(chosen) : await this.createKeyConfig(toolkit);
    const account = await composio.connectedAccounts
      .initiate(userId, authConfigId, { allowMultiple: true, config: { authScheme: API_KEY_SCHEME, val: { ...values, status: "ACTIVE" } } })
      .catch((error: unknown) => {
        const status = composioHttpStatus(error);
        if (status === undefined || status < 400 || status >= 500 || status === 408 || status === 429) throw error;
        throw new ConnectionRejectedError(`o Composio recusou a conta de ${toolkit} (${status}): ${error instanceof Error ? error.message : String(error)}`);
      });
    if (account.status === "ACTIVE") return;
    // A conta que nasceu sem funcionar nao fica na lista.
    await composio.connectedAccounts.delete(account.id);
    throw new ConnectionRejectedError(`a conta de ${toolkit} ficou ${account.status}`);
  }

  /** Com o Tool Router ligado: sem ele, as sessoes do Composio (e o MCP delas) nao enxergam as contas conectadas aqui. */
  private async withToolRouter(config: AuthConfig): Promise<string> {
    if (config.isEnabledForToolRouter !== true) {
      const composio = await this.composio();
      await composio.authConfigs.update(config.id, { type: config.isComposioManaged === false ? "custom" : "default", isEnabledForToolRouter: true });
    }
    return config.id;
  }

  /** A configuracao por chave de API do servico: quem traz a chave e cada conta, nao ela. */
  private async createKeyConfig(toolkit: string): Promise<string> {
    const composio = await this.composio();
    const created = await composio.authConfigs.create(toolkit, {
      type: "use_custom_auth",
      authScheme: API_KEY_SCHEME,
      name: `${toolkit} (Braid)`,
      credentials: {},
      isEnabledForToolRouter: true,
    });
    return created.id;
  }

  /** A configuracao com o login do proprio Composio (como `toolkits.authorize`). */
  private async createManagedConfig(toolkit: string): Promise<string> {
    const composio = await this.composio();
    const created = await composio.authConfigs.create(toolkit, {
      type: "use_composio_managed_auth",
      name: `${toolkit} (Braid)`,
      isEnabledForToolRouter: true,
    });
    return created.id;
  }

  async deleteAccount(accountId: string): Promise<void> {
    const composio = await this.composio();
    await composio.connectedAccounts.delete(accountId);
  }
}

/** Uma conta do projeto e o `user_id` com que ela foi ligada: o Composio recusa a execucao em que os dois nao combinam. */
interface UsableAccount {
  userId: string;
  connectedAccountId?: string;
}

/** O executor das ferramentas de um servico sobre o SDK `@composio/core`, carregado so na primeira chamada. */
export class ComposioToolExecutor implements ExternalToolExecutor {
  private readonly composio: () => Promise<Composio>;
  private readonly accounts = new Map<string, Promise<UsableAccount>>();

  constructor(
    apiKey: string,
    private readonly toolkit: string,
  ) {
    this.composio = createLazyComposioClient(apiKey);
  }

  async execute(userId: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
    const composio = await this.composio();
    const account = await this.accountOf(userId);
    const result = await composio.tools.execute(tool, { ...account, arguments: args, dangerouslySkipVersionCheck: true });
    if (result.successful === false) throw new Error(result.error ?? `${tool} failed`);
    return result.data;
  }

  /** Uma escolha por executor, que vive uma execucao; a que falhou nao fica guardada. */
  private accountOf(userId: string): Promise<UsableAccount> {
    let chosen = this.accounts.get(userId);
    if (!chosen) {
      chosen = this.chooseAccount(userId);
      this.accounts.set(userId, chosen);
      chosen.catch(() => this.accounts.delete(userId));
    }
    return chosen;
  }

  /**
   * A conta ligada pelo app vem primeiro. Sem ela, a unica ativa do projeto, com o `user_id` da dona dela. Com varias, nenhuma:
   * o projeto pode ter contas de outras pessoas, e o agente nao escolhe sozinho de quem e a caixa que vai abrir.
   */
  private async chooseAccount(userId: string): Promise<UsableAccount> {
    const composio = await this.composio();
    const active = { toolkitSlugs: [this.toolkit], statuses: ["ACTIVE" as const] };
    const own = await composio.connectedAccounts.list({ ...active, userIds: [userId], limit: 1 });
    if (own.items.length > 0) return { userId };
    const project = await composio.connectedAccounts.list({ ...active, limit: 2 });
    const [only, another] = project.items;
    if (!only) throw new Error(`No connected account for ${this.toolkit}`);
    if (another) throw new Error(`Há mais de uma conta de ${this.toolkit} no projeto do Composio e nenhuma foi ligada por aqui. Ligue em Configurações → Conexões a que o agente deve usar.`);
    // O `list` nao promete mais o `user_id`, e o SDK nao o repassa: a dona sai do cliente REST, conta a conta.
    const { user_id: owner } = await composio.getClient().connectedAccounts.retrieve(only.id);
    if (!owner) throw new Error(`O Composio não disse de quem é a conta de ${this.toolkit}. Ligue-a em Configurações → Conexões.`);
    return { userId: owner, connectedAccountId: only.id };
  }
}
