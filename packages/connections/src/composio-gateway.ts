import type { ComposioToolDto, ComposioToolkitDto } from "@repo/contracts";
import type { ComposioAccount, ComposioToolkitDetails, ConnectionsGateway, ExternalToolExecutor } from "./gateway";
import {
  classifyToolAccess,
  extractToolParams,
  isToolEnabledInChat,
  sortComposioTools,
  toolkitDocLinksOf,
} from "./tool-metadata";

type Composio = import("@composio/core", { with: { "resolution-mode": "import" } }).Composio;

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
  authConfigDetails?: Array<{ mode?: string | null }> | null;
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

/** O maior `limit` que a API aceita por pagina de ferramentas. */
const TOOLS_PAGE_SIZE = 1000;
/** Teto de paginas por servico: 20 mil ferramentas, muito acima do maior toolkit. */
const MAX_TOOL_PAGES = 20;

function toToolkit(raw: RawToolkit): ComposioToolkitDto {
  return { slug: raw.slug, name: raw.name, logo: raw.meta?.logo || null, description: raw.meta?.description || null };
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

  return {
    slug,
    name: raw.name,
    logo: raw.meta?.logo || null,
    description: raw.meta?.description || null,
    categories,
    authSchemes,
    toolsCount: typeof raw.meta?.toolsCount === "number" ? raw.meta.toolsCount : null,
    docs: toolkitDocLinksOf(slug, raw.meta?.appUrl),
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
    sdk ??= import("@composio/core").then(({ Composio }) => new Composio({ apiKey }));
    return sdk;
  };
}

/** O adaptador de conexoes e catalogo sobre o SDK `@composio/core`, carregado so quando a chave existe. */
export class ComposioConnectionsGateway implements ConnectionsGateway {
  private readonly composio: () => Promise<Composio>;

  constructor(apiKey: string) {
    this.composio = createLazyComposioClient(apiKey);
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
        })) as unknown as { items?: RawTool[] | null; next_cursor?: string | null };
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

  async listAccounts(userId: string): Promise<ComposioAccount[]> {
    const composio = await this.composio();
    const accounts: ComposioAccount[] = [];
    let cursor: string | undefined;
    do {
      const page = await composio.connectedAccounts.list({ userIds: [userId], limit: 100, ...(cursor ? { cursor } : {}) });
      for (const item of page.items) {
        accounts.push({ id: item.id, toolkitSlug: item.toolkit.slug, status: item.status, alias: item.alias ?? null, createdAt: item.createdAt });
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return accounts;
  }

  async startConnection(userId: string, toolkit: string, callbackUrl?: string): Promise<string> {
    const composio = await this.composio();
    const authConfigId = await this.authConfigFor(toolkit);
    // `allowMultiple`: reconectar uma conta vencida abre outra; a antiga sai pelo "Desconectar".
    const request = await composio.connectedAccounts.link(userId, authConfigId, { ...(callbackUrl ? { callbackUrl } : {}), allowMultiple: true });
    if (!request.redirectUrl) throw new Error(`O Composio nao devolveu o Connect Link de ${toolkit}`);
    return request.redirectUrl;
  }

  /**
   * A configuracao de autenticacao do servico no projeto; sem nenhuma, cria a gerenciada pelo Composio (como `toolkits.authorize`).
   * Sempre com o Tool Router ligado: sem ele, as sessoes do Composio (e o MCP delas) nao enxergam as contas conectadas aqui.
   */
  private async authConfigFor(toolkit: string): Promise<string> {
    const composio = await this.composio();
    const existing = await composio.authConfigs.list({ toolkit });
    const enabled = existing.items.find((config) => config.status === "ENABLED") ?? existing.items[0];
    if (enabled) {
      if (enabled.isEnabledForToolRouter !== true) {
        await composio.authConfigs.update(enabled.id, { type: enabled.isComposioManaged === false ? "custom" : "default", isEnabledForToolRouter: true });
      }
      return enabled.id;
    }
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

/** O executor de ferramentas externas sobre o SDK `@composio/core`, carregado so na primeira chamada. */
export class ComposioToolExecutor implements ExternalToolExecutor {
  private readonly composio: () => Promise<Composio>;

  constructor(apiKey: string) {
    this.composio = createLazyComposioClient(apiKey);
  }

  async execute(userId: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
    const composio = await this.composio();
    const result = await composio.tools.execute(tool, { userId, arguments: args, dangerouslySkipVersionCheck: true });
    if (result.successful === false) throw new Error(result.error ?? `${tool} failed`);
    return result.data;
  }
}

/** O executor do ambiente: so com `COMPOSIO_API_KEY`; sem ela as ferramentas dizem que o servico nao esta configurado. */
export function composioToolExecutorFromEnv(env: Record<string, string | undefined> = process.env): ExternalToolExecutor | undefined {
  const key = env.COMPOSIO_API_KEY;
  return key ? new ComposioToolExecutor(key) : undefined;
}
