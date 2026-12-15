import type { ArtifactRepository } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class SetArtifactBookmarkUseCase {
  constructor(private readonly artifactRepository: Pick<ArtifactRepository, "setBookmark">) {}

  /**
   * Salva o artefato em Salvos ou o tira de la (ADR 0048). Vale a ultima gravacao: repetir o mesmo valor nao muda nada, e
   * salvar o que ja esta salvo mantem o instante. Nao e edicao do conteudo, entao nao pede `expectedRevision`.
   */
  async execute(input: { artifactId: string; bookmarked: boolean }, actor: AuthenticatedUser): Promise<void> {
    await this.artifactRepository.setBookmark(input.artifactId, actor.userId, input.bookmarked ? new Date() : null);
  }
}
