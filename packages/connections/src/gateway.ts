import type {
  ComposioConnectionStatus,
  ComposioToolDto,
  ComposioToolkitDocLinks,
  ComposioToolkitDto,
} from "@repo/contracts";

/** Uma conta conectada como o Composio a devolve, antes de juntar o nome e o logo do servico. */
export interface ComposioAccount {
  id: string;
  toolkitSlug: string;
  status: string;
  alias: string | null;
  createdAt: string;
}

/** Metadados completos de um servico do Composio para a tela de detalhe. */
export interface ComposioToolkitDetails {
  slug: string;
  name: string;
  logo: string | null;
  description: string | null;
  categories: string[];
  authSchemes: string[];
  toolsCount: number | null;
  docs: ComposioToolkitDocLinks;
}

/**
 * O Composio visto pelo app: o catalogo de servicos, as contas do projeto e o Connect Link. O `userId` e o id do usuario no
 * app; a chave do projeto Composio e a de cada pessoa, guardada no vault, e so o worker a abre (#476).
 */
export interface ConnectionsGateway {
  /** O catalogo, filtrado pelo texto quando ha, mais usados primeiro. */
  searchToolkits(query: string, limit: number): Promise<ComposioToolkitDto[]>;
  /** Os servicos destes slugs, para dar nome e logo as contas. */
  toolkitsBySlug(slugs: readonly string[]): Promise<ComposioToolkitDto[]>;
  /** Detalhes e links oficiais de um toolkit pelo slug; `null` quando nao existe. */
  getToolkit(slug: string): Promise<ComposioToolkitDetails | null>;
  /** Lista as ferramentas disponiveis de um toolkit ordenadas por disponibilidade no chat, acesso e slug. */
  listTools(slug: string): Promise<ComposioToolDto[]>;
  /** As contas do projeto da chave, ligadas pelo app ou no painel do Composio. */
  listAccounts(): Promise<ComposioAccount[]>;
  /** Abre o Connect Link do servico para o usuario e devolve o endereco. */
  startConnection(userId: string, toolkit: string, callbackUrl?: string): Promise<string>;
  deleteAccount(accountId: string): Promise<void>;
}

/**
 * Executor de ferramentas externas (ex.: `GMAIL_FETCH_EMAILS`) em nome do usuario do app
 * (`userId` e o id do usuario no app, ADR 0049).
 */
export interface ExternalToolExecutor {
  execute(userId: string, tool: string, args: Record<string, unknown>): Promise<unknown>;
}

/** Os status que os clientes veem; `INITIATED` (link aberto e abandonado) fica de fora. */
export const VISIBLE_STATUSES: readonly ComposioConnectionStatus[] = ["ACTIVE", "EXPIRED", "FAILED", "INACTIVE"];
