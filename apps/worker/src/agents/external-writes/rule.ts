/**
 * A regra das escritas num servico externo com a chave da pessoa (ADR 0095): pura, sem rede nem banco. Entram a operacao e o
 * destino, saem `free`, `ask` ou `never`; as permissoes da pessoa chegam por uma porta.
 */

/** `free`: o agente faz; `ask`: so com o sim da pessoa; `never`: o agente nao tem a ferramenta. */
export type Verdict = "free" | "ask" | "never";

/** Onde a escrita cai. A permissao vale pelo `target` (no GitHub, `dono/repositorio`); o resto e para o registro. */
export interface ExternalDestination {
  target: string;
  branch?: string;
  number?: number;
}

export interface ExternalWrite {
  service: string;
  operation: string;
  /** O padrao do catalogo. `free` e o que escolher um repositorio libera; sem permissao gravada ele tambem pergunta. */
  level: Verdict;
  /** Sem valor, o destino nao deu para determinar. */
  destination: ExternalDestination | undefined;
  /** `false`: permissao nenhuma libera (fora do catalogo, parametro desconhecido, destino incerto, `.github/`). */
  allowable: boolean;
}

/** O que liberou uma escrita: a regra do repositorio escolhido, ou o "sempre permitir" daquela operacao nele. */
export type WriteAuthorization = "rule" | "permission";

/**
 * As permissoes de **uma pessoa**, lidas na hora da chamada: remover uma vale para a proxima acao de uma execucao em andamento.
 */
export interface WritePermissions {
  allows(service: string, operation: string, target: string): Promise<WriteAuthorization | false>;
}

/** Sem permissao gravada toda escrita pergunta. E o padrao de quem monta a regra sem dizer as permissoes. */
export const NO_PERMISSIONS: WritePermissions = { allows: async () => false };

export type WriteDecision = { verdict: "free"; authorizedBy: WriteAuthorization } | { verdict: "ask" | "never" };

export async function decideWrite(write: ExternalWrite, permissions: WritePermissions): Promise<WriteDecision> {
  if (write.level === "never") return { verdict: "never" };
  if (!write.allowable || !write.destination) return { verdict: "ask" };
  const authorizedBy = await permissions.allows(write.service, write.operation, write.destination.target);
  return authorizedBy ? { verdict: "free", authorizedBy } : { verdict: "ask" };
}
