import type { Artifact } from "../entities/artifact.entity";

export interface ArtifactRepository {
  /** Devolve o artefato gravado; com `idempotencyKey`, a mesma chave do mesmo dono devolve o que ja existe. */
  save(artifact: Artifact): Promise<Artifact>;
  update(artifact: Artifact, actorUserId: string, expectedRevision: number): Promise<void>;
  /**
   * Salva o artefato do usuario em Salvos (`at`) ou o tira de la (`null`), sem mexer em `revision` nem em `updatedAt`
   * (ADR 0048). Salvar o que ja esta salvo mantem o instante. Devolve o artefato como ficou.
   */
  setBookmark(artifactId: string, actorUserId: string, at: Date | null): Promise<Artifact>;
  delete(artifactId: string, actorUserId: string): Promise<void>;
  findById(artifactId: string): Promise<Artifact | null>;
  /** Os artefatos que existem e nao foram apagados; ids ausentes ficam de fora, e a ordem nao e a dos ids. */
  findByIds(artifactIds: readonly string[]): Promise<Artifact[]>;
  /** Os artefatos do usuario, do editado mais recentemente para o mais antigo, sem as copias. */
  listByUserId(userId: string, filter?: { types?: readonly string[] }): Promise<Artifact[]>;
  /** Os artefatos globais de um tipo, por nome. */
  listGlobal(type: string): Promise<Artifact[]>;
}
