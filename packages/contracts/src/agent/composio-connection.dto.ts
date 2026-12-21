/**
 * Conexoes do Composio (`/api/ai/connections`): as contas de servicos externos (Gmail, GitHub, Notion...) que o
 * usuario liga no Composio para os agentes usarem. O `user_id` no Composio e o id do usuario no app.
 */

/** Um servico do catalogo do Composio (o "toolkit"). */
export interface ComposioToolkitDto {
  /** O identificador no Composio (`gmail`, `github`). */
  slug: string;
  name: string;
  /** O endereco do logo; `null` quando o Composio nao tem. */
  logo: string | null;
  description: string | null;
}

/**
 * A situacao da conta no Composio: `ACTIVE` funciona; `EXPIRED`, `FAILED` e `INACTIVE` pedem reconectar.
 * `INITIATED` (link aberto e nao concluido) nao chega aos clientes.
 */
export type ComposioConnectionStatus = "ACTIVE" | "EXPIRED" | "FAILED" | "INACTIVE";

/** Uma conta do usuario ligada a um servico. */
export interface ComposioConnectionDto {
  /** O id da conta no Composio: e o que o `DELETE` recebe. */
  id: string;
  toolkit: ComposioToolkitDto;
  status: ComposioConnectionStatus;
  /** O apelido da conta no Composio, quando ha. */
  alias: string | null;
  createdAt: string;
}

/** `GET /api/ai/connections`. Sem a chave do Composio da pessoa no Vault, `configured` e `false` e a lista vem vazia. */
export interface ComposioConnectionsDto {
  configured: boolean;
  connections: ComposioConnectionDto[];
}

/** `POST /api/ai/connections`: o servico a ligar e para onde o Composio devolve a pessoa ao terminar. */
export interface StartComposioConnectionInput {
  toolkit: string;
  /**
   * Endereco http(s) absoluto; o Composio acrescenta `status=success` ou `status=failed`. Sem ele (o Android), o
   * Composio mostra a propria pagina de fim e o app rele as contas quando volta ao primeiro plano.
   */
  callbackUrl?: string;
}

/** A resposta do `POST`: o Connect Link do Composio, onde a pessoa autoriza a conta. */
export interface StartComposioConnectionResult {
  redirectUrl: string;
}

/** Nivel de acesso de uma ferramenta do Composio. */
export type ComposioToolAccess = "read" | "write" | "send";

/** Links oficiais de documentacao de um servico no Composio e do proprio servico. */
export interface ComposioToolkitDocLinks {
  composioMcpUrl: string;
  composioToolkitUrl: string;
  serviceAppUrl: string | null;
}

/** Parametro de entrada de uma ferramenta do Composio. */
export interface ComposioToolParamDto {
  name: string;
  type: string;
  required: boolean;
  description: string | null;
}

/** Ferramenta disponivel em um toolkit do Composio. */
export interface ComposioToolDto {
  slug: string;
  name: string;
  description: string;
  access: ComposioToolAccess;
  enabledInChat: boolean;
  params: ComposioToolParamDto[];
}

/** Grupo de capacidades do guia em portugues gerado para um toolkit. */
export interface ComposioToolkitGuideCapabilityDto {
  group: string;
  access: ComposioToolAccess;
  accessNote?: string | null;
  items: string[];
}

/** Exemplo de uso no chat para o guia de um toolkit. */
export interface ComposioToolkitGuideExampleDto {
  command: string | null;
  prompt: string;
}

/** Conteudo do guia em portugues gerado pelo agente para um toolkit. */
export interface ComposioToolkitGuideContentDto {
  overview: string;
  capabilities: ComposioToolkitGuideCapabilityDto[];
  examples: ComposioToolkitGuideExampleDto[];
  caveats: string[];
  officialMcpDocUrl: string;
}

/**
 * Estado atual do guia inicial de um toolkit. Com `generating` ou `failed`, `content` (com `toolCount` e `generatedAt`) e o
 * guia anterior quando houver: a tela o mostra ate o novo ficar pronto.
 */
export interface ComposioToolkitGuideStateDto {
  status: "generating" | "ready" | "failed" | "unavailable";
  content: ComposioToolkitGuideContentDto | null;
  toolCount: number | null;
  generatedAt: string | null;
  error: string | null;
  /** Quando a proxima atualizacao cabe no limite (3 por servico em 7 dias); `null` quando cabe agora. */
  refreshAvailableAt: string | null;
}

/** Situacao de suporte do toolkit no chat do Braid. */
export interface ComposioToolkitChatSupportDto {
  status: "enabled" | "planned";
  command: string | null;
  label: string;
}

/** `GET /api/ai/connections/toolkits/:slug`: detalhe completo do servico, contas, docs, tools e guia. */
export interface ComposioToolkitDetailDto {
  slug: string;
  name: string;
  logo: string | null;
  description: string | null;
  categories: string[];
  authSchemes: string[];
  toolsCount: number | null;
  docs: ComposioToolkitDocLinks;
  accounts: ComposioConnectionDto[];
  chatSupport: ComposioToolkitChatSupportDto;
  tools: ComposioToolDto[];
  guide: ComposioToolkitGuideStateDto;
}
