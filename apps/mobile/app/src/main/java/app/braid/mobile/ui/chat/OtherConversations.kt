package app.braid.mobile.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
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
 * A faixa "Em andamento" do topo do chat (C1 Linha Pura): borda a borda, sem caixa arredondada, com fios de 1 dp e
 * contagem em pílula mono. Tocar numa linha abre a conversa no chat. Sem nenhuma, não é desenhada.
 */
@Composable
fun OtherConversations(
    conversations: List<ChatOther>,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (conversations.isEmpty()) return
    val scheme = MaterialTheme.colorScheme
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .bleed(CHAT_MARGIN)
                .background(scheme.surface)
                .semantics {
                    contentDescription =
                        "Outras conversas em andamento"
                },
    ) {
        Row(
            Modifier.fillMaxWidth().height(30.dp).padding(horizontal = CHAT_MARGIN),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val faint = braidTokens().faint
            Text(
                text = "EM ANDAMENTO",
                modifier = Modifier.semantics { heading() },
                color = faint,
                fontFamily = BraidMonoFont,
                fontSize = 10.5.sp,
                lineHeight = 16.sp,
                letterSpacing = 0.08.em,
            )
            Text(
                text = conversations.size.toString(),
                modifier =
                    Modifier
                        .background(scheme.background, CircleShape)
                        .border(1.dp, scheme.outline, CircleShape)
                        .padding(horizontal = 6.dp),
                color = scheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 10.sp,
                lineHeight = 16.sp,
            )
        }
        for (conversation in conversations) {
            OtherConversationRow(conversation, onOpen)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
    }
}

@Composable
private fun OtherConversationRow(
    conversation: ChatOther,
    onOpen: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tone = agentToneColor(remember(conversation.status) { agentStatusIcon(conversation.status) }.tone)
    Column {
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 40.dp)
                .clickable(role = Role.Button, onClickLabel = "Abrir a conversa") { onOpen(conversation.id) }
                .padding(horizontal = CHAT_MARGIN),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(BraidIcons.messageSquare, size = 15.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
            Text(
                text = conversation.title,
                modifier = Modifier.weight(1f),
                color = scheme.onSurface,
                fontSize = 13.sp,
                lineHeight = 18.sp,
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
                        fontFamily = BraidMonoFont,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                        maxLines = 1,
                    )
                }
                AgentStatusIcon(status = conversation.status, size = 16.dp)
            }
        }
    }
}
