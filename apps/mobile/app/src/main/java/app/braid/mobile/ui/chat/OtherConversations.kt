package app.braid.mobile.ui.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.agentStatusIcon
import app.braid.mobile.ui.tasks.agentStatusLabel
import app.braid.mobile.ui.tasks.agentToneColor

/**
 * A faixa "Em andamento" do topo do chat (canvas "Assistente com nova conversa", `other-conversations.tsx` do web): as
 * outras conversas que ainda têm turno rodando, cada uma com o título e o status do turno ("Trabalhando", "Na fila"). Tocar
 * numa linha fecha o chat e abre a tarefa da conversa. Sem nenhuma, não é desenhada.
 */
@Composable
fun OtherConversations(
    conversations: List<ChatOther>,
    links: ChatEntityLinks,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (conversations.isEmpty()) return
    val scheme = MaterialTheme.colorScheme
    Surface(
        modifier =
            modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp).semantics {
                contentDescription =
                    "Outras conversas em andamento"
            },
        shape = RoundedCornerShape(14.dp),
        color = scheme.surface,
        border = BorderStroke(1.dp, scheme.outline),
    ) {
        Column {
            Row(
                Modifier.fillMaxWidth().height(36.dp).padding(horizontal = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val faint = braidTokens().faint
                Text(
                    text = "EM ANDAMENTO",
                    modifier = Modifier.semantics { heading() },
                    color = faint,
                    fontFamily = BraidMonoFont,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    letterSpacing = 0.1.em,
                )
                Text(text = conversations.size.toString(), color = faint, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 16.sp)
            }
            for (conversation in conversations) {
                OtherConversationRow(conversation, links, onClose)
            }
        }
    }
}

@Composable
private fun OtherConversationRow(
    conversation: ChatOther,
    links: ChatEntityLinks,
    onClose: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tone = agentToneColor(remember(conversation.status) { agentStatusIcon(conversation.status) }.tone)
    val open = links.openTask
    Column {
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .then(
                    if (open != null) {
                        Modifier.clickable(role = Role.Button, onClickLabel = "Abrir a conversa") {
                            onClose()
                            open(conversation.id)
                        }
                    } else {
                        Modifier
                    },
                ).padding(horizontal = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(BraidIcons.messageSquare, size = 16.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
            Text(
                text = conversation.title,
                modifier = Modifier.weight(1f),
                color = scheme.onSurface,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                // O ícone já diz o nome por inteiro ("Agente, trabalhando"); o texto é só para quem enxerga.
                agentStatusLabel(conversation.status)?.let { label ->
                    Text(
                        text = label,
                        modifier = Modifier.clearAndSetSemantics {},
                        color = tone,
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                        maxLines = 1,
                    )
                }
                AgentStatusIcon(status = conversation.status, size = 16.dp)
            }
        }
    }
}
