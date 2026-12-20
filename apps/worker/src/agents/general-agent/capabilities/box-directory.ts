import { deriveUserBoxSecret, userBoxUrl } from "@repo/runtime/user-box";

/**
 * Onde fica o box de cada usuario (ADR 0057) e com que segredo o worker assina o token do coder para ele. O worker so pergunta com o
 * `userId` da execucao, que vem do banco (nunca do modelo nem de um argumento de tool): o endereco e o segredo saem desse id por
 * funcoes puras, entao uma execucao de A nunca recebe o endereco nem o segredo do box de B. O box confere o dono de novo do lado dele.
 */
export interface UserBoxTarget {
  /** O endereco do box, sem o caminho: o MCP e `/mcp`, e as rotas de controle `/v1/...`. */
  url: string;
  /** O segredo do box deste usuario (derivado do mestre): o token do coder e assinado com ele. */
  secret: string;
  /** `cloud`: o container do usuario no cluster; `local`: o box no computador do dono (modo local). */
  kind: "cloud" | "local";
}

export interface UserBoxDirectory {
  /** O box de `userId`, ou nada quando nao ha box configurado para ninguem. */
  resolve(userId: string): UserBoxTarget | undefined;
}

export interface UserBoxDirectoryOptions {
  /** `AGENT_BOX_MASTER_SECRET`: de onde sai o segredo do box de cada usuario. */
  masterSecret: string;
  /** `AGENT_BOX_NAMESPACE`: o namespace dos boxes no cluster (o box de cada usuario e o Service com o nome derivado do id dele). */
  namespace?: string;
  /**
   * `AGENT_LOCAL_BOX_URL`: o box no computador do dono (modo local, `pnpm dev`). Quando existe, vale no lugar do da nuvem; ele so
   * atende o proprio dono, e a execucao de outro usuario cai no 403 do box e roda como `researcher`.
   */
  localUrl?: string;
}

/** O diretorio de boxes do worker: o box local quando ha, senao o do usuario no namespace dos boxes, senao nenhum. */
export function createUserBoxDirectory(options: UserBoxDirectoryOptions): UserBoxDirectory {
  return {
    resolve(userId) {
      if (!userId) return undefined;
      const secret = deriveUserBoxSecret(options.masterSecret, userId);
      if (options.localUrl) return { url: options.localUrl, secret, kind: "local" };
      if (options.namespace) return { url: userBoxUrl(userId, { namespace: options.namespace }), secret, kind: "cloud" };
      return undefined;
    },
  };
}
