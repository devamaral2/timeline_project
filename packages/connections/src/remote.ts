import type { ComposioToolDto, ComposioToolkitDto } from "@repo/contracts";
import type { ComposioAccount, ComposioToolkitDetails, ConnectionsGateway } from "./gateway";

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
  | { op: "deleteAccount"; accountId: string };

export type ConnectionsResponse =
  | { ok: true; value: unknown }
  /** `not_configured`: a pessoa nao tem chave do Composio em uso. `failed`: o Composio ou o worker nao atenderam. */
  | { ok: false; reason: "not_configured" | "failed" };

/** Um gateway que entrega cada chamada a `send`, que resolve com o valor ou lanca o erro que a API quiser mostrar. */
export function remoteConnectionsGateway(send: (request: ConnectionsRequest) => Promise<unknown>): ConnectionsGateway {
  return {
    searchToolkits: (query, limit) => send({ op: "searchToolkits", query, limit }) as Promise<ComposioToolkitDto[]>,
    toolkitsBySlug: async (slugs) => (slugs.length === 0 ? [] : ((await send({ op: "toolkitsBySlug", slugs: [...slugs] })) as ComposioToolkitDto[])),
    getToolkit: (slug) => send({ op: "getToolkit", slug }) as Promise<ComposioToolkitDetails | null>,
    listTools: (slug) => send({ op: "listTools", slug }) as Promise<ComposioToolDto[]>,
    // O `userId` do argumento nao viaja: o pedido ja e da pessoa.
    listAccounts: () => send({ op: "listAccounts" }) as Promise<ComposioAccount[]>,
    startConnection: (_userId, toolkit, callbackUrl) => send({ op: "startConnection", toolkit, ...(callbackUrl ? { callbackUrl } : {}) }) as Promise<string>,
    deleteAccount: async (accountId) => void (await send({ op: "deleteAccount", accountId })),
  };
}

/** Atende um pedido com o gateway da chave de `userId`, a pessoa dona do pedido. */
export function runConnectionsRequest(gateway: ConnectionsGateway, userId: string, request: ConnectionsRequest): Promise<unknown> {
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
      return gateway.listAccounts(userId);
    case "startConnection":
      return gateway.startConnection(userId, request.toolkit, request.callbackUrl);
    case "deleteAccount":
      return gateway.deleteAccount(request.accountId);
    default:
      throw new Error("Unknown connections request");
  }
}
