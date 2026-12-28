import type { ComposioToolDto, ComposioToolkitDto } from "@repo/contracts";
import type { ComposioAccount, ComposioToolkitDetails, ConnectionStart, ConnectionsGateway } from "./gateway";

/** Os dados de uma conta por chave, cifrados com a chave publica do vault: e so assim que eles passam pela caixa de pedidos. */
export interface SealedCredentials {
  keyVersion: number;
  /** Em base64. */
  enc: string;
  /** Em base64. */
  ciphertext: string;
}

/** O nome a que o texto cifrado fica ligado: o de um servico nao abre como o de outro, nem como uma chave guardada no vault. */
export function sealedCredentialsName(toolkit: string): string {
  return `composio-connection:${toolkit}`;
}

/**
 * O gateway visto de outro processo (#476). A API nao abre o vault, entao cada chamada ao Composio vira um pedido que o worker
 * atende com a chave da pessoa. O pedido nao leva o `userId`: quem atende usa o da pessoa que o criou, e nenhum outro.
 */
export type ConnectionsRequest =
  | { op: "searchToolkits"; query: string; limit: number }
  | { op: "toolkitsBySlug"; slugs: string[] }
  | { op: "getToolkit"; slug: string }
  | { op: "listTools"; slug: string }
  | { op: "listAccounts" }
  | { op: "startConnection"; toolkit: string; callbackUrl?: string }
  | { op: "connectWithKey"; toolkit: string; sealed: SealedCredentials }
  | { op: "deleteAccount"; accountId: string };

export type ConnectionsResponse =
  | { ok: true; value: unknown }
  /**
   * `not_configured`: a pessoa nao tem chave do Composio em uso. `rejected`: o Composio nao aceitou os dados da conta por
   * chave. `failed`: o Composio ou o worker nao atenderam.
   */
  | { ok: false; reason: "not_configured" | "rejected" | "failed" };

/**
 * Um gateway que entrega cada chamada a `send`, que resolve com o valor ou lanca o erro que a API quiser mostrar. `seal` cifra
 * os dados de uma conta por chave antes de o pedido existir.
 */
export function remoteConnectionsGateway(
  send: (request: ConnectionsRequest) => Promise<unknown>,
  seal: (toolkit: string, credentials: Readonly<Record<string, string>>) => SealedCredentials,
): ConnectionsGateway {
  return {
    searchToolkits: (query, limit) => send({ op: "searchToolkits", query, limit }) as Promise<ComposioToolkitDto[]>,
    toolkitsBySlug: async (slugs) => (slugs.length === 0 ? [] : ((await send({ op: "toolkitsBySlug", slugs: [...slugs] })) as ComposioToolkitDto[])),
    getToolkit: (slug) => send({ op: "getToolkit", slug }) as Promise<ComposioToolkitDetails | null>,
    listTools: (slug) => send({ op: "listTools", slug }) as Promise<ComposioToolDto[]>,
    listAccounts: () => send({ op: "listAccounts" }) as Promise<ComposioAccount[]>,
    // O `userId` do argumento nao viaja: o pedido ja e da pessoa.
    startConnection: (_userId, toolkit, callbackUrl) => send({ op: "startConnection", toolkit, ...(callbackUrl ? { callbackUrl } : {}) }) as Promise<ConnectionStart>,
    connectWithKey: async (_userId, toolkit, credentials) => void (await send({ op: "connectWithKey", toolkit, sealed: seal(toolkit, credentials) })),
    deleteAccount: async (accountId) => void (await send({ op: "deleteAccount", accountId })),
  };
}

/** Atende um pedido com o gateway da chave de `userId`, a pessoa dona do pedido. `open` abre o que `seal` cifrou. */
export async function runConnectionsRequest(
  gateway: ConnectionsGateway,
  userId: string,
  request: ConnectionsRequest,
  open: (toolkit: string, sealed: SealedCredentials) => Record<string, string>,
): Promise<unknown> {
  switch (request.op) {
    case "searchToolkits":
      return gateway.searchToolkits(request.query, request.limit);
    case "toolkitsBySlug":
      return gateway.toolkitsBySlug(request.slugs);
    case "getToolkit":
      return gateway.getToolkit(request.slug);
    case "listTools":
      return gateway.listTools(request.slug);
    case "listAccounts":
      return gateway.listAccounts();
    case "startConnection":
      return gateway.startConnection(userId, request.toolkit, request.callbackUrl);
    case "connectWithKey":
      return gateway.connectWithKey(userId, request.toolkit, open(request.toolkit, request.sealed));
    case "deleteAccount":
      return gateway.deleteAccount(request.accountId);
    default:
      throw new Error("Unknown connections request");
  }
}
