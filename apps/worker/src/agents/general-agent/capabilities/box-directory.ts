import { deriveUserBoxSecret } from "@repo/runtime/user-box";

/**
 * O box no computador do dono (modo local, ADR 0057): o endereco e o da configuracao, o mesmo para todos, e o box confere o dono do
 * lado dele. Na nuvem o worker nao calcula endereco: ele o recebe do auth junto com o computador ligado (`agents/computer`).
 */
export interface UserBoxTarget {
  /** O endereco do box, sem o caminho: o MCP e `/mcp`, e as rotas de controle `/v1/...`. */
  url: string;
  /**
   * A credencial anterior: o segredo do box deste usuario (derivado do mestre), com que o worker assina o token do coder quando nao
   * fala com o auth (ADR 0061). Ausente sem o segredo mestre.
   */
  secret?: string;
}

export interface UserBoxDirectory {
  /** O box de `userId`, ou nada quando nao ha box local configurado. */
  resolve(userId: string): UserBoxTarget | undefined;
}

export interface UserBoxDirectoryOptions {
  /** `AGENT_BOX_MASTER_SECRET`: de onde sai o segredo do box de cada usuario, para a credencial anterior. */
  masterSecret?: string;
  /**
   * `AGENT_LOCAL_BOX_URL`: o box no computador do dono (modo local, `pnpm dev`). Ele so atende o proprio dono, e a execucao de
   * outro usuario cai no 403 do box e roda como `researcher`.
   */
  localUrl?: string;
}

/** O box local, quando ha. O `userId` vem do banco (nunca do modelo nem de um argumento de tool). */
export function createUserBoxDirectory(options: UserBoxDirectoryOptions): UserBoxDirectory {
  return {
    resolve(userId) {
      if (!userId || !options.localUrl) return undefined;
      return { url: options.localUrl, ...(options.masterSecret ? { secret: deriveUserBoxSecret(options.masterSecret, userId) } : {}) };
    },
  };
}
