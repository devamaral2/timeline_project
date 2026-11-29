package app.braid.mobile.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.ui.tasks.TaskSituationGlyph

/**
 * Revisada e Guardada, embaixo da última resposta, à direita (canvas "Dois ícones sob a resposta"): só o ícone, sem círculo nem
 * borda, alvo de 44 dp. Uma conversa tem uma situação só, então ligar um desliga o outro; tocar no ligado desliga os dois (a
 * conversa fica para revisar). Ligado é `brandAccent`; desligado, `faint`. Par do `ReviewMarks` do web.
 */
@Composable
internal fun ReviewMarks(
    choice: TaskSituation,
    onToggle: (TaskSituation) -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .offset(x = 10.dp, y = (-6).dp)
            .semantics { contentDescription = "Situação da conversa" },
        horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End),
    ) {
        ReviewMark(TaskSituation.Reviewed, "Revisada", choice == TaskSituation.Reviewed, onToggle)
        ReviewMark(TaskSituation.Bookmarked, "Guardar", choice == TaskSituation.Bookmarked, onToggle)
    }
}

@Composable
private fun ReviewMark(
    situation: TaskSituation,
    label: String,
    on: Boolean,
    onToggle: (TaskSituation) -> Unit,
) {
    val tokens = braidTokens()
    Box(
        Modifier
            .size(44.dp)
            .toggleable(value = on, role = Role.Button, onValueChange = { onToggle(situation) })
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        TaskSituationGlyph(situation, size = 20.dp, description = label, color = if (on) tokens.brandAccent else tokens.faint)
    }
}
