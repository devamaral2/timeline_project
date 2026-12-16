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

/** `GET /api/ai/connections`. Sem `COMPOSIO_API_KEY` no ambiente, `configured` e `false` e a lista vem vazia. */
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
