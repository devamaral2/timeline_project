import type { Composio } from "@composio/core" with { "resolution-mode": "import" };
import type { ComposioConnectionStatus, ComposioToolkitDto } from "@repo/contracts";

/** Uma conta conectada como o Composio a devolve, antes de juntar o nome e o logo do servico. */
export interface ComposioAccount {
  id: string;
  toolkitSlug: string;
  status: string;
  alias: string | null;
  createdAt: string;
}

/**
 * O Composio visto pela API: o catalogo de servicos, as contas de um usuario e o Connect Link. O `userId` e o id do
 * usuario no app; a chave do projeto Composio (`COMPOSIO_API_KEY`) nunca sai do servidor.
 */
export interface ComposioConnectionsGateway {
  /** O catalogo, filtrado pelo texto quando ha, mais usados primeiro. */
  searchToolkits(query: string, limit: number): Promise<ComposioToolkitDto[]>;
  /** Os servicos destes slugs, para dar nome e logo as contas. */
  toolkitsBySlug(slugs: readonly string[]): Promise<ComposioToolkitDto[]>;
  listAccounts(userId: string): Promise<ComposioAccount[]>;
  /** Abre o Connect Link do servico para o usuario e devolve o endereco. */
  startConnection(userId: string, toolkit: string, callbackUrl?: string): Promise<string>;
  deleteAccount(accountId: string): Promise<void>;
}

/** Os status que os clientes veem; `INITIATED` (link aberto e abandonado) fica de fora. */
export const VISIBLE_STATUSES: readonly ComposioConnectionStatus[] = ["ACTIVE", "EXPIRED", "FAILED", "INACTIVE"];

interface RawToolkit {
  slug: string;
  name: string;
  no_auth?: boolean;
  meta?: { logo?: string | null; description?: string | null } | null;
}

function toToolkit(raw: RawToolkit): ComposioToolkitDto {
  return { slug: raw.slug, name: raw.name, logo: raw.meta?.logo || null, description: raw.meta?.description || null };
}

/** O adaptador sobre o SDK `@composio/core`, carregado so quando a chave existe. */
export class ComposioSdkConnectionsGateway implements ComposioConnectionsGateway {
  private sdk?: Promise<Composio>;

  constructor(private readonly apiKey: string) {}

  private composio() {
    this.sdk ??= import("@composio/core").then(({ Composio }) => new Composio({ apiKey: this.apiKey }));
    return this.sdk;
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
