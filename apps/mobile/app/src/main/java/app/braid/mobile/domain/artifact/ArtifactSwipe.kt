package app.braid.mobile.domain.artifact

import java.time.Instant

/*
 * O gesto de uma linha de Artefatos (ADR 0048), como o `artifact-swipe.ts` do web: deslizar para a direita guarda o artefato em
 * Salvos; no artefato que já está salvo o mesmo gesto o tira de lá. Não há ação para a esquerda e nada apaga: excluir só existe
 * no detalhe. A lista é uma só: salvo ou não, o artefato continua nela e a linha só troca a marca e volta ao lugar.
 */

/** O que o gesto faz: o nome (para o leitor de tela e a coluna), o que o artefato passa a ser e se a linha fica onde está. */
data class ArtifactSwipeAction(
    val label: String,
    /** O que o artefato passa a ser: salvo (`true`) ou fora de Salvos (`false`). */
    val bookmarked: Boolean,
    /** A linha fica onde está depois da ação, em vez de fechar a altura e sair: o artefato continua na lista. */
    val returns: Boolean,
)

/** A ação do gesto para a direita; o artefato global não se guarda e a linha dele não desliza. */
fun artifactSwipe(artifact: Artifact): ArtifactSwipeAction? {
    if (artifact.global) return null
    val saved = artifact.bookmarkedAt != null
    return ArtifactSwipeAction(
        label = if (saved) "Tirar de Salvos" else "Salvar",
        bookmarked = !saved,
        returns = true,
    )
}

/** O artefato como a lista o mostra logo depois do gesto, antes de a gravação voltar; guardar de novo mantém o instante. */
fun afterBookmark(
    artifact: Artifact,
    bookmarked: Boolean,
    now: Instant,
): Artifact = artifact.copy(bookmarkedAt = if (bookmarked) artifact.bookmarkedAt ?: now else null)
