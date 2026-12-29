import type { VaultKeyStatus } from "@repo/contracts/vault";

/** O que se guarda de uma chave cifrada: o `SealedSecret` de `@repo/vault`, que este pacote nao importa. */
export interface VaultSealed {
  keyVersion: number;
  enc: Uint8Array;
  ciphertext: Uint8Array;
}

/**
 * Uma chave cifrada como sai do banco. `userId` e `name` sao os da linha: e com eles que se abre o texto cifrado, nunca com
 * os que o chamador tem na mao.
 */
export interface StoredVaultKey extends VaultSealed {
  id: string;
  userId: string;
  name: string;
}

/** `current`: a aceita pelo servico. `candidate`: a salva depois, que ainda nao a substituiu. */
export type VaultKeySlot = "current" | "candidate";

/** Uma chave como a lista a mostra, sem o texto cifrado. */
export interface VaultKeyRecord {
  name: string;
  slot: VaultKeySlot;
  status: VaultKeyStatus;
  lastFour: string | null;
  /** A conferencia ainda vai acontecer. Falso numa linha `checking`: o worker desistiu. */
  awaitingCheck: boolean;
  savedAt: Date;
  checkedAt: Date | null;
}

export interface SaveVaultKeyInput {
  userId: string;
  name: string;
  sealed: VaultSealed;
  lastFour: string | null;
  now: Date;
  /** Quantas gravacoes a pessoa faz numa janela. Conferido e contado na mesma transacao da gravacao. */
  limit: { max: number; windowMs: number };
}

export type SaveVaultKeyResult =
  | { saved: true; keys: VaultKeyRecord[] }
  /** O limite foi atingido e nada mudou; `retryAt` e quando cabe a proxima. */
  | { saved: false; retryAt: Date }
  /** O nome e o de uma API personalizada (ADR 0098) que a pessoa nao tem, ou que saiu com o pedido a caminho: nada mudou. */
  | { saved: false; gone: true };

/** Uma chave que venceu para ser conferida, ja reservada para quem a pegou. */
export interface DueVaultKey extends StoredVaultKey {
  /** Contando esta. */
  attempts: number;
}

/** Quantas linhas estao cifradas com uma versao do par. */
export interface VaultVersionCount {
  keyVersion: number;
  rows: number;
}

export interface VaultKeyStore {
  /** As chaves da pessoa, e so dela. */
  list(userId: string): Promise<VaultKeyRecord[]>;
  /** Grava a chave nova como `candidate`, no lugar da que houver; a `current` nao muda. Devolve as chaves deste nome. */
  saveCandidate(input: SaveVaultKeyInput): Promise<SaveVaultKeyResult>;
  /** Apaga as duas linhas deste nome. */
  remove(userId: string, name: string): Promise<void>;
  /** A chave que uma execucao da pessoa pode usar: a `current` aceita. */
  findUsable(userId: string, name: string): Promise<StoredVaultKey | undefined>;
  /**
   * O servico recusou a chave **em uso**: a linha que a execucao leu (`id`) fica `rejected`. Sem efeito (`false`) se ela ja foi
   * trocada ou apagada: a chave nova da pessoa nao e recusada por causa da anterior.
   */
  refuseCurrent(id: string, now: Date): Promise<boolean>;

  /** Reserva ate `limit` conferencias vencidas: ninguem as pega de novo antes de `leaseUntil`. */
  claimDue(input: { now: Date; leaseUntil: Date; limit: number }): Promise<DueVaultKey[]>;
  /** O servico aceitou: a `candidate` passa a `current`. Sem efeito se ela ja foi trocada ou apagada. */
  accept(id: string, now: Date): Promise<void>;
  /** O servico recusou: a `candidate` fica `rejected` e a `current` segue valendo. Mesma guarda de `accept`. */
  refuse(id: string, now: Date): Promise<void>;
  /** Sem resposta: confere de novo em `at`, ou nunca mais (`null`). Mesma guarda de `accept`. */
  postpone(id: string, at: Date | null): Promise<void>;

  /** A troca do par: quantas linhas, de qualquer pessoa e situacao, ha em cada versao. */
  versionCounts(): Promise<VaultVersionCount[]>;
  /** As linhas de uma versao, em ordem de `id`, a partir da seguinte a `afterId`. */
  listByKeyVersion(input: { keyVersion: number; afterId?: string; limit: number }): Promise<StoredVaultKey[]>;
  /**
   * Troca o que esta cifrado na linha e nada mais. So se ela ainda e a lida (mesmo `id`, versao, `enc` e texto cifrado): a
   * chave que a pessoa apagou ou trocou desde a leitura fica como ela a deixou (`false`).
   */
  replaceSealed(read: StoredVaultKey, sealed: VaultSealed): Promise<boolean>;
}
