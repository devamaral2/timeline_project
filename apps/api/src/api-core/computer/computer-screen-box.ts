import { userBoxUrl } from "@repo/runtime/user-box";

/**
 * Onde fica a tela do computador de quem pediu (ADR 0065). O `userId` e sempre o da sessao, que o auth encaminha: nada do pedido
 * escolhe o box. A credencial que abre a tela nao nasce aqui: o auth a assina e a API so a repassa, sem segredo nenhum.
 */
export interface ScreenBoxDirectory {
  /** O endereco do box de `userId`, sem caminho, ou nada quando esta instalacao nao tem computador para ninguem. */
  resolve(userId: string): string | undefined;
  /** O box configurado e o do computador do dono (`pnpm dev`), que normalmente nao tem tela. */
  readonly local: boolean;
}

export interface ScreenBoxOptions {
  /** `AGENT_BOX_NAMESPACE`: o namespace dos boxes no cluster. */
  namespace?: string;
  /** `AGENT_LOCAL_BOX_URL`: o box no computador do dono; quando existe, vale no lugar do da nuvem, como no worker. */
  localUrl?: string;
}

export function createScreenBoxDirectory(options: ScreenBoxOptions): ScreenBoxDirectory {
  const { namespace, localUrl } = options;
  return {
    local: Boolean(localUrl),
    resolve(userId) {
      if (!userId) return undefined;
      return localUrl ?? (namespace ? userBoxUrl(userId, { namespace }) : undefined);
    },
  };
}
