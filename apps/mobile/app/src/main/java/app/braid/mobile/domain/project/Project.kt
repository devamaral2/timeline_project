package app.braid.mobile.domain.project

import app.braid.mobile.domain.task.Clearable

/**
 * O projeto de uma tarefa ou de um artefato (`projectSchema`): [personal] é o padrão de quem não escolheu nenhum, e o
 * único de marca neutra por padrão. [glyph] e [color] são opcionais e vêm das listas predefinidas.
 */
data class Project(
    val id: String,
    val name: String,
    val personal: Boolean,
    val glyph: String? = null,
    val color: String? = null,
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
