package app.braid.mobile.ui.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon

/**
 * O link do topo do chat com uma conversa carregada (canvas "Conversa da tarefa de chat no Assistente", `conversation-link.tsx`
 * do web): o ícone de tarefas, o título da conversa e "Ver tarefa", que volta ao detalhe. Sem para onde ir (sem a ligação
 * da tarefa), não é desenhado.
 */
@Composable
fun ConversationLink(
    conversation: OpenedConversation,
    links: ChatEntityLinks,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val open = links.openTask ?: return
    val scheme = MaterialTheme.colorScheme
    Surface(
        modifier = modifier.fillMaxWidth().padding(top = 4.dp, bottom = 12.dp),
        shape = RoundedCornerShape(14.dp),
        color = scheme.surface,
        border = BorderStroke(1.dp, scheme.outline),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button) {
                    onClose()
                    open(conversation.id)
                }.padding(horizontal = 14.dp)
                .semantics(mergeDescendants = true) { contentDescription = "Ver a tarefa “${conversation.title}”" },
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(BraidIcons.listChecks, size = 18.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
            Text(
                text = conversation.title,
                modifier = Modifier.weight(1f).clearAndSetSemantics {},
                color = scheme.onBackground,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = "Ver tarefa",
                modifier = Modifier.clearAndSetSemantics {},
                color = scheme.onBackground,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
            )
            SvgIcon(BraidIcons.arrowRight, size = 16.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
        }
    }
}
