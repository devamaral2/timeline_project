package app.braid.mobile.ui.project

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.domain.project.Project

/**
 * A linha do projeto nos detalhes de uma tarefa ou de um artefato (o `ProjectDetailLink` do web): a porta para os
 * detalhes do projeto a partir deles ("Abrir pasta" tem o seu "Ver o projeto"). Sem seta; a área de toque mínima é a do
 * Compose, sem aumentar o fato.
 */
@Composable
internal fun ProjectDetailLink(
    project: Project,
    onOpen: (String) -> Unit,
) {
    Box(
        Modifier
            .clickable(role = Role.Button) { onOpen(project.id) }
            .semantics(mergeDescendants = true) { contentDescription = "Abrir o projeto ${project.name}" },
    ) {
        ProjectLine(project)
    }
}
