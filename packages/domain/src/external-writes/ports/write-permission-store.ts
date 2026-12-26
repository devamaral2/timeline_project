/** Uma permissao de escrita num servico externo (ADR 0095): pessoa, servico, operacao, destino, quem criou e quando. */
export interface StoredWritePermission {
  service: string;
  operation: string;
  target: string;
  /** O que se sabia do destino ao gravar; `null`: nao deu para saber. */
  publicDestination: boolean | null;
  createdBy: string;
  createdAt: Date;
}

export interface GrantWritePermissionInput extends Omit<StoredWritePermission, "createdAt"> {
  userId: string;
  now: Date;
}

export interface WritePermissionStore {
  /** As permissoes da pessoa, e so dela, por destino e operacao. */
  list(userId: string): Promise<StoredWritePermission[]>;
  /** Grava. A que ja existe fica com quem a criou e quando; so o que se sabe do destino se atualiza. */
  grant(input: GrantWritePermissionInput): Promise<StoredWritePermission>;
  /** Remove; a que nao existe nao e erro. */
  revoke(userId: string, service: string, operation: string, target: string): Promise<void>;
  /** Se a pessoa tem, no destino, alguma destas operacoes. */
  holds(userId: string, service: string, operations: readonly string[], target: string): Promise<boolean>;
}
