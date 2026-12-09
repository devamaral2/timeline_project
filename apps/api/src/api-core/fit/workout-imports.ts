import { WORKOUT_SESSION_ARTIFACT_TYPES } from "@repo/contracts/artifact-types";
import type { ArtifactRepository } from "../../domain/ports";

/**
 * Quais arquivos `.fit` a pessoa ja importou. A chave e o nome do arquivo (`sourceFile` do treino): o relogio manda um
 * e-mail por atividade, e o mesmo anexo aparece em varias buscas. `save_workout` ja nao duplica a mesma sessao (a chave e
 * o inicio), mas reescreveria um treino que a pessoa editou: quem importa pergunta antes.
 */
export interface WorkoutImports {
  /** O treino que veio deste arquivo, se houver. */
  findBySourceFile(userId: string, filename: string): Promise<{ artifactId: string } | undefined>;
}

export class ArtifactWorkoutImports implements WorkoutImports {
  constructor(private readonly artifacts: Pick<ArtifactRepository, "listByUserId">) {}

  async findBySourceFile(userId: string, filename: string): Promise<{ artifactId: string } | undefined> {
    const sessions = await this.artifacts.listByUserId(userId, { types: [...WORKOUT_SESSION_ARTIFACT_TYPES] });
    const found = sessions
      .filter((artifact) => artifact.userId === userId && (artifact.data as { sourceFile?: string }).sourceFile === filename)
      .sort((left, right) => left.id.localeCompare(right.id))[0];
    return found ? { artifactId: found.id } : undefined;
  }
}
