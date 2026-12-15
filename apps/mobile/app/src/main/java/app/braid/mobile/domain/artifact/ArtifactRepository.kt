package app.braid.mobile.domain.artifact

import app.braid.mobile.domain.task.Clearable

/** O que a lista pede à API. Tudo ausente traz todos os artefatos do usuário. */
data class ArtifactFilters(
    val type: ArtifactType? = null,
    /** O catálogo global do [type] (os seletores de alimento e exercício da edição), em vez dos artefatos do usuário. */
    val global: Boolean = false,
    val tag: String? = null,
    /** O texto da busca; em branco não filtra. */
    val query: String? = null,
    /** Quantos artefatos pedir (os seletores da tarefa pedem 50); ausente, a API decide. */
    val limit: Int? = null,
)

interface ArtifactRepository {
    /** Os artefatos que combinam com [filters], do mais recente para o mais antigo (a ordem é a da API). */
    suspend fun list(filters: ArtifactFilters = ArtifactFilters()): List<Artifact>

    /** O artefato com todas as tarefas em que aparece. Inexistente ou de outro dono sobe como [ArtifactNotFoundException]. */
    suspend fun get(id: String): Artifact

    /**
     * Cria o artefato e devolve o id. [idempotencyKey] é a chave do formulário: repetir a mesma não cria outro. [taskIds]
     * liga o artefato a essas tarefas; nulo não manda o campo. [projectId] é o projeto escolhido; sem ele a API põe o
     * artefato no projeto da tarefa em que nasce ou em `diario`.
     */
    suspend fun create(
        draft: ArtifactDraft,
        idempotencyKey: String,
        taskIds: List<String>? = null,
        projectId: String? = null,
    ): String

    /**
     * Grava o conteúdo inteiro do artefato de texto livre com a [revision] que a tela leu, no [type] que ele já tem:
     * corrigir o texto de um resumo de e-mail não o transforma em nota. Revisão velha (409) sobe como
     * [app.braid.mobile.domain.task.StaleRevisionException]; qualquer outra falha sobe como exceção. [taskIds] troca as
     * tarefas de pessoa ligadas ao artefato por essas; nulo não manda o campo e deixa as ligações como estão.
     * [projectId] muda o projeto: nulo não manda o campo; `Clearable(null)` devolve o artefato a `diario`.
     */
    suspend fun updateText(
        id: String,
        revision: Int,
        text: TextContent,
        type: ArtifactType = ArtifactType.Text,
        taskIds: List<String>? = null,
        projectId: Clearable<String>? = null,
    )

    /**
     * Guarda o artefato em Salvos ([bookmarked] verdadeiro) ou o tira de lá. Não é uma edição: não pede revisão e não a muda.
     * O artefato global não se guarda (a API recusa); qualquer falha sobe como exceção.
     */
    suspend fun setBookmark(
        id: String,
        bookmarked: Boolean,
    )

    /** Exclui o artefato. */
    suspend fun delete(id: String)
}

/** O que a pessoa escreve num artefato de texto: [name] ausente deixa a API escolher o nome. */
data class TextContent(
    val name: String?,
    val tags: List<String>,
    val body: String,
)

/** Um artefato novo: o texto livre ou o alimento, que o agente calcula depois (o `inputText` do contrato). */
sealed interface ArtifactDraft {
    data class Text(
        val content: TextContent,
    ) : ArtifactDraft

    data class Meal(
        val description: String,
    ) : ArtifactDraft
}

/** A API responde 404 para o artefato que não existe e 403 para o de outro usuário: a tela diz só que não há artefato. */
class ArtifactNotFoundException(
    cause: Throwable? = null,
) : Exception("Artefato não encontrado.", cause)
