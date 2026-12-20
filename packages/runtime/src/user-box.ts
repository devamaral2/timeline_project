import { createHash, createHmac } from "node:crypto";

/**
 * O box de cada usuario (ADR 0057): o nome, o endereco e o segredo do box de um usuario saem so do id dele, por funcoes puras
 * que o worker, o `apps/box-controller` e o `apps/agent-box` dividem. Nada aqui vem do modelo nem de um argumento de tool: o worker
 * chama com o `userId` da execucao (do banco), o controlador com o `userId` que o auth criou.
 *
 * - O **nome** e um hash do id: um id com caracteres estranhos nunca vira outro nome de recurso, outro host ou outro caminho.
 * - O **segredo** do box e derivado do segredo mestre (`AGENT_BOX_MASTER_SECRET`) pelo id. O box guarda so o dele: um box tomado
 *   nao assina token que outro box aceite, nem token do MCP do app (que usa o `AGENT_RUN_TOKEN_SECRET`, outro segredo).
 *
 * Importe por `@repo/runtime/user-box`: sem dependencia, como o `run-token`.
 */

/** A porta em que todo box escuta (a mesma do Dockerfile do box). */
export const USER_BOX_PORT = 3800;

/** O tamanho minimo do segredo mestre, o mesmo do `AGENT_RUN_TOKEN_SECRET`. */
export const MIN_MASTER_SECRET_LENGTH = 32;

const SECRET_LABEL = "braid-user-box-secret:v1:";
const NAME_LABEL = "braid-user-box-name:v1:";

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim() === "") throw new Error("O box precisa do id do usuario.");
}

/**
 * O segredo com que o box de `userId` confere o token por execucao (64 caracteres hexadecimais): HMAC-SHA256 do segredo mestre
 * sobre o id. O worker assina com ele; o controlador o grava no Secret do box daquele usuario e em nenhum outro lugar.
 */
export function deriveUserBoxSecret(masterSecret: string, userId: string): string {
  if (typeof masterSecret !== "string" || masterSecret.length < MIN_MASTER_SECRET_LENGTH) {
    throw new Error(`AGENT_BOX_MASTER_SECRET precisa ter pelo menos ${MIN_MASTER_SECRET_LENGTH} caracteres.`);
  }
  assertUserId(userId);
  return createHmac("sha256", masterSecret).update(`${SECRET_LABEL}${userId}`).digest("hex");
}

/**
 * O nome do box de `userId`: `box-` e 24 caracteres hexadecimais do hash do id. Serve de nome de Deployment, Service, PVC e
 * Secret no Kubernetes (rotulo DNS minusculo, ate 63 caracteres) e de nome de container no Docker.
 */
export function userBoxId(userId: string): string {
  assertUserId(userId);
  return `box-${createHash("sha256").update(`${NAME_LABEL}${userId}`).digest("hex").slice(0, 24)}`;
}

export interface UserBoxUrlOptions {
  /** O namespace dos boxes (`AGENT_BOX_NAMESPACE`), um rotulo DNS. */
  namespace: string;
  /** Padrao: `USER_BOX_PORT`. */
  port?: number;
  /** Padrao: `cluster.local`. */
  clusterDomain?: string;
}

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;

/** O endereco interno do box de `userId` no cluster: o Service com o nome do box, no namespace dos boxes. */
export function userBoxUrl(userId: string, options: UserBoxUrlOptions): string {
  if (!DNS_LABEL.test(options.namespace)) throw new Error(`O namespace dos boxes nao e um rotulo DNS: "${options.namespace}".`);
  const domain = options.clusterDomain ?? "cluster.local";
  if (!/^[a-z0-9.-]+$/.test(domain)) throw new Error(`O dominio do cluster nao vale: "${domain}".`);
  return `http://${userBoxId(userId)}.${options.namespace}.svc.${domain}:${options.port ?? USER_BOX_PORT}`;
}
