package app.braid.mobile.ui.taskdetail

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import app.braid.mobile.domain.artifact.whenLabel
import java.time.Instant

/**
 * "Registro", a última seção do detalhe de uma tarefa (o `RecordSection` do web): quando nasceu e quando mudou por
 * último. Uma data que a API não mandou some com a linha; [changing] (o turno de uma conversa em curso) diz "agora".
 */
@Composable
internal fun TaskRecordSection(
    createdAt: Instant?,
    updatedAt: Instant?,
    now: Instant,
    changing: Boolean = false,
) {
    if (createdAt == null && updatedAt == null) return
    Section("Registro") {
        Column {
            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            createdAt?.let { FactRow("Criado") { FactText(whenLabel(it, now)) } }
            val updated = if (changing) "agora" else updatedAt?.let { whenLabel(it, now) }
            updated?.let { FactRow("Última alteração") { FactText(it) } }
        }
    }
}
