package app.braid.mobile.domain.executor

import app.braid.mobile.domain.task.TaskActor
import kotlinx.coroutines.flow.Flow

/**
 * De quem são os artefatos que a aba Artefatos mostra: os seus, os dos agentes ou os
 * dois. [actor] é o filtro; `null` deixa passar os dois. Agenda e Tarefas só têm tarefa
 * de pessoa e não o usam (as conversas e as agendadas dos agentes moram em Execuções).
 */
enum class ViewMode(
    val code: String,
    val actor: TaskActor?,
) {
    Human("human", TaskActor.Human),
    Agent("agent", TaskActor.Agent),
    All("all", null),
    ;

    companion object {
        val Default = All

        /** O modo com este código; qualquer outro valor (inclusive `null`) vale o padrão. */
        fun fromCode(code: String?): ViewMode = entries.firstOrNull { it.code == code } ?: Default
    }
}

/** A escolha de executor, guardada no aparelho: sobrevive a fechar o app. */
interface ViewModeRepository {
    val mode: Flow<ViewMode>

    suspend fun select(mode: ViewMode)
}
