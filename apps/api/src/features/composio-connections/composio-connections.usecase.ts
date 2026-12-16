import { type ConnectionsGateway, sortComposioTools, VISIBLE_STATUSES } from "@repo/connections";
import type {
  ComposioConnectionDto,
  ComposioConnectionStatus,
  ComposioConnectionsDto,
  ComposioToolkitChatSupportDto,
  ComposioToolkitDetailDto,
  ComposioToolkitDto,
  StartComposioConnectionResult,
} from "@repo/contracts";
import { NotFoundError } from "../../common/http-errors";

const MAX_QUERY_LENGTH = 100;
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 50;
const SLUG_PATTERN = /^[a-z0-9_-]{1,100}$/;

function chatSupportFor(slug: string): ComposioToolkitChatSupportDto {
  if (slug === "gmail") {
    return { status: "enabled", command: "/email", label: "Ativo no chat via /email" };
  }
  return { status: "planned", command: null, label: "Conta pronta · comando no chat em breve" };
}

/** Sem a chave do Composio no ambiente, as rotas que mudam ou buscam respondem 404: o recurso nao existe aqui. */
function required(gateway: ConnectionsGateway | undefined): ConnectionsGateway {
  if (!gateway) throw new NotFoundError("Composio não configurado neste ambiente");
  return gateway;
}

function isVisible(status: string): status is ComposioConnectionStatus {
  return (VISIBLE_STATUSES as readonly string[]).includes(status);
}

/** As contas do usuario no Composio, com nome e logo do servico, as que funcionam primeiro e depois por nome. */
export class ListComposioConnectionsUseCase {
  constructor(private readonly gateway: ConnectionsGateway | undefined) {}

  async execute(userId: string): Promise<ComposioConnectionsDto> {
    if (!this.gateway) return { configured: false, connections: [] };
    const accounts = (await this.gateway.listAccounts(userId)).filter((account) => isVisible(account.status));
    const slugs = [...new Set(accounts.map((account) => account.toolkitSlug))];
    const toolkits = new Map((await this.gateway.toolkitsBySlug(slugs)).map((toolkit) => [toolkit.slug, toolkit]));
    const connections: ComposioConnectionDto[] = accounts.map((account) => ({
      id: account.id,
      toolkit: toolkits.get(account.toolkitSlug) ?? { slug: account.toolkitSlug, name: account.toolkitSlug, logo: null, description: null },
      status: account.status as ComposioConnectionStatus,
      alias: account.alias,
      createdAt: account.createdAt,
    }));
    connections.sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || a.toolkit.name.localeCompare(b.toolkit.name, "pt-BR"));
    return { configured: true, connections };
  }
}

/** O catalogo do Composio filtrado pelo texto digitado. */
export class SearchComposioToolkitsUseCase {
  constructor(private readonly gateway: ConnectionsGateway | undefined) {}

  execute(input: { query: string; limit?: number }): Promise<ComposioToolkitDto[]> {
    const gateway = required(this.gateway);
    const query = input.query.trim().slice(0, MAX_QUERY_LENGTH);
    return gateway.searchToolkits(query, Math.min(input.limit ?? DEFAULT_LIMIT, MAX_LIMIT));
  }
}

/** Abre o Connect Link de um servico para o usuario. */
export class StartComposioConnectionUseCase {
  constructor(private readonly gateway: ConnectionsGateway | undefined) {}

  async execute(userId: string, input: { toolkit: string; callbackUrl?: string }): Promise<StartComposioConnectionResult> {
    const gateway = required(this.gateway);
    return { redirectUrl: await gateway.startConnection(userId, input.toolkit.toLowerCase(), input.callbackUrl) };
  }
}

/** Desconecta uma conta: so a que pertence ao usuario; a de outro responde como inexistente. */
export class DeleteComposioConnectionUseCase {
  constructor(private readonly gateway: ConnectionsGateway | undefined) {}

  async execute(userId: string, connectionId: string): Promise<void> {
    const gateway = required(this.gateway);
    const owned = (await gateway.listAccounts(userId)).some((account) => account.id === connectionId);
    if (!owned) throw new NotFoundError("Conexão não encontrada");
    await gateway.deleteAccount(connectionId);
  }
}

/** Detalhes de um servico do Composio, contas do usuario, links oficiais e situacao no chat. */
export class GetComposioToolkitDetailUseCase {
  constructor(private readonly gateway: ConnectionsGateway | undefined) {}

  async execute(userId: string, rawSlug: string): Promise<ComposioToolkitDetailDto> {
    const gateway = required(this.gateway);
    const slug = rawSlug.trim().toLowerCase();
    if (!SLUG_PATTERN.test(slug)) throw new NotFoundError("Serviço não encontrado");

    const toolkit = await gateway.getToolkit(slug);
    if (!toolkit) throw new NotFoundError("Serviço não encontrado");

    const [allAccounts, rawTools] = await Promise.all([
      gateway.listAccounts(userId),
      gateway.listTools(toolkit.slug),
    ]);

    const summary: ComposioToolkitDto = {
      slug: toolkit.slug,
      name: toolkit.name,
      logo: toolkit.logo,
      description: toolkit.description,
    };

    const accounts: ComposioConnectionDto[] = allAccounts
      .filter((account) => isVisible(account.status) && account.toolkitSlug.toLowerCase() === toolkit.slug.toLowerCase())
      .map((account) => ({
        id: account.id,
        toolkit: summary,
        status: account.status as ComposioConnectionStatus,
        alias: account.alias,
        createdAt: account.createdAt,
      }))
      .sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || b.createdAt.localeCompare(a.createdAt));

    return {
      slug: toolkit.slug,
      name: toolkit.name,
      logo: toolkit.logo,
      description: toolkit.description,
      categories: toolkit.categories,
      authSchemes: toolkit.authSchemes,
      toolsCount: toolkit.toolsCount,
      docs: toolkit.docs,
      accounts,
      chatSupport: chatSupportFor(toolkit.slug),
      tools: sortComposioTools(rawTools),
      guide: {
        status: "unavailable",
        content: null,
        toolCount: null,
        generatedAt: null,
        error: null,
      },
    };
  }
}
