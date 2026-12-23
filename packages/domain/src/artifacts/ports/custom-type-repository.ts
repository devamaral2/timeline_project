import type { Artifact } from "../entities/artifact.entity";
import type { CustomType } from "../entities/custom-type.entity";

export interface CustomTypeRepository {
  /**
   * Grava o tipo e o primeiro registro dele, ou nenhum dos dois. Com a mesma chave de idempotencia do mesmo dono, devolve
   * os que ja existem.
   */
  create(type: CustomType, first: Artifact): Promise<{ type: CustomType; record: Artifact; replayed: boolean }>;
  /** Recusa quando a revisao gravada nao e `expectedRevision`. */
  update(type: CustomType, expectedRevision: number): Promise<void>;
  /** Os tipos da pessoa, do alterado mais recentemente para o mais antigo. */
  listByUserId(userId: string): Promise<CustomType[]>;
  find(userId: string, id: string): Promise<CustomType | null>;
  /** Os registros vivos de um tipo, do mais recente para o mais antigo. */
  recordsOf(typeId: string, limit?: number): Promise<Artifact[]>;
}
