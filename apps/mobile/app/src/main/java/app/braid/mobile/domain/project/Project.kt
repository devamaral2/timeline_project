package app.braid.mobile.domain.project

import app.braid.mobile.domain.task.Clearable

/**
 * O projeto de uma tarefa ou de um artefato (`projectSchema`): [personal] é o padrão de quem não escolheu nenhum. A
 * marca em uso vem do servidor: [glyph] é o id no catálogo e [hue] o matiz (0 a 359), nulo na marca neutra.
 * [glyphChosen] diz se a pessoa escolheu o glifo, e [color] é a cor escolhida, nula quando automática.
 */
data class Project(
    val id: String,
    val name: String,
    val personal: Boolean,
    /** Nulo no projeto que ainda não foi salvo: não há marca a desenhar. */
    val glyph: String? = null,
    val glyphChosen: Boolean = false,
    val hue: Int? = null,
    val color: String? = null,
) {
    companion object {
        /** O que o formulário mostra enquanto ninguém escolheu: o registro nasce em `diario`. Ainda sem marca. */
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
