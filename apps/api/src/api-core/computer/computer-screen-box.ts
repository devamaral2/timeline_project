import { deriveUserScreenSecret, signScreenToken } from "@repo/runtime/screen-token";
import { userBoxUrl } from "@repo/runtime/user-box";

/**
 * Onde fica a tela do computador de quem pediu e com que credencial a API a abre (ADR 0065). O `userId` e sempre o da sessao, que o
 * auth encaminha: nada do pedido escolhe o box.
 */
export interface ScreenBox {
  /** O endereco do box, sem caminho. */
  url: string;
  /** A credencial da tela, curta: abre `/v1/screen` e nada mais. */
  credential: string;
}

export interface ScreenBoxDirectory {
  /** O box de `userId`, ou nada quando esta instalacao nao tem tela para ninguem. */
  resolve(userId: string): ScreenBox | undefined;
  /** O box configurado e o do computador do dono (`pnpm dev`), que normalmente nao tem tela. */
  readonly local: boolean;
}

export interface ScreenBoxOptions {
  /** `AGENT_SCREEN_ROOT_SECRET`: a raiz da tela, que o carregador deriva do segredo mestre. A API nunca ve o mestre. */
  screenRootSecret?: string;
  /** `AGENT_BOX_NAMESPACE`: o namespace dos boxes no cluster. */
  namespace?: string;
  /** `AGENT_LOCAL_BOX_URL`: o box no computador do dono; quando existe, vale no lugar do da nuvem, como no worker. */
  localUrl?: string;
}

/**
 * A credencial da tela de uma pessoa, a unica funcao que a faz: o ticket #445 a troca pelo token assinado pelo auth (spec #431).
 */
function screenCredential(screenRootSecret: string, userId: string): string {
  return signScreenToken({ secret: deriveUserScreenSecret(screenRootSecret, userId), userId });
}

export function createScreenBoxDirectory(options: ScreenBoxOptions): ScreenBoxDirectory {
  const { screenRootSecret, namespace, localUrl } = options;
  return {
    local: Boolean(localUrl),
    resolve(userId) {
      if (!userId || !screenRootSecret) return undefined;
      const url = localUrl ?? (namespace ? userBoxUrl(userId, { namespace }) : undefined);
      return url ? { url, credential: screenCredential(screenRootSecret, userId) } : undefined;
    },
  };
}
