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

/**
 * As permissoes de **uma pessoa**, lidas na hora da chamada: remover uma vale para a proxima acao de uma execucao em andamento.
 */
export interface WritePermissions {
  allows(service: string, operation: string, target: string): Promise<boolean>;
}

/** Sem permissao gravada toda escrita pergunta. E o padrao de quem monta a regra sem dizer as permissoes. */
export const NO_PERMISSIONS: WritePermissions = { allows: async () => false };

export async function decideWrite(write: ExternalWrite, permissions: WritePermissions): Promise<Verdict> {
  if (write.level === "never") return "never";
  if (!write.allowable || !write.destination) return "ask";
  return (await permissions.allows(write.service, write.operation, write.destination.target)) ? "free" : "ask";
}
