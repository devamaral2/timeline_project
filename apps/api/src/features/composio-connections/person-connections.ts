import type { AgentsStore } from "@repo/agents/store";
import { type ConnectionsGateway, type ConnectionsRequest, type ConnectionsResponse, remoteConnectionsGateway } from "@repo/connections";
import type { VaultKeyStore } from "@repo/domain";
import { ConflictError, HttpError } from "../../common/http-errors";

/** A pessoa nao tem chave do Composio em uso. As telas levam ao Vault. */
export class ComposioKeyMissingError extends ConflictError {
  constructor() {
    super("Falta a sua chave do Composio. Salve-a em Configurações → Provedores.");
  }
}

/** O Composio visto por uma pessoa, com a chave dela. `undefined`: ela nao tem chave em uso. */
export interface PersonConnections {
  forUser(userId: string): Promise<ConnectionsGateway | undefined>;
}

export interface WorkerConnectionsOptions {
  /** Sem o `agents.db` nao ha como falar com o worker. */
  requests: AgentsStore["composioRequests"] | undefined;
  vaultKeys: Pick<VaultKeyStore, "findUsable">;
  /** Quanto a API espera o worker: a lista de ferramentas de um servico grande leva ate ~25 s no Composio. */
  timeoutMs?: number;
  pollMs?: number;
}

const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_POLL_MS = 50;

/**
 * As conexoes de cada pessoa: a API nao abre o vault (ADR 0066), entao cada chamada ao Composio e um pedido na caixa do
 * `agents.db`, que o worker atende com a chave dela. A API so confere se ha chave em uso, sem abri-la.
 */
export function workerConnections({ requests, vaultKeys, timeoutMs = DEFAULT_TIMEOUT_MS, pollMs = DEFAULT_POLL_MS }: WorkerConnectionsOptions): PersonConnections {
  async function ask(userId: string, request: ConnectionsRequest): Promise<unknown> {
    if (!requests) throw new HttpError(503, "As conexões não estão disponíveis agora.");
    const id = await requests.create(userId, request);
    try {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const found = await requests.response(id);
        if (found) {
          const response = found.response as ConnectionsResponse;
          if (response.ok) return response.value;
          if (response.reason === "not_configured") throw new ComposioKeyMissingError();
          throw new HttpError(502, "Não foi possível falar com o Composio. Tente novamente.");
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
      throw new HttpError(504, "O Composio demorou demais para responder. Tente novamente.");
    } finally {
      await requests.remove(id);
    }
  }

  return {
    async forUser(userId) {
      if (!(await vaultKeys.findUsable(userId, "composio"))) return undefined;
      return remoteConnectionsGateway((request) => ask(userId, request));
    },
  };
}
