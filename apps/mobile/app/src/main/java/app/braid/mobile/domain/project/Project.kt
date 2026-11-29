package app.braid.mobile.domain.project

import app.braid.mobile.domain.task.Clearable

/**
 * O projeto de uma tarefa ou de um artefato (`projectSchema`): [personal] é o padrão de quem não escolheu nenhum, e o
 * único de marca neutra.
 */
data class Project(
    val id: String,
    val name: String,
    val personal: Boolean,
) {
    companion object {
        /** O que o formulário mostra enquanto ninguém escolheu: o registro nasce em `diario`. A marca só depende do nome. */
        val Personal = Project(id = "", name = "diario", personal = true)
    }
}

/**
 * O `projectId` do corpo de uma edição: ausente se a escolha é o projeto gravado ([saved]) ou se não há escolha. Voltar
 * ao `diario` manda `null`; outro projeto manda o id.
 */
fun projectIdChange(
    chosen: Project?,
    saved: Project?,
): Clearable<String>? = chosen?.takeIf { it.id != saved?.id }?.let { Clearable(if (it.personal) null else it.id) }
