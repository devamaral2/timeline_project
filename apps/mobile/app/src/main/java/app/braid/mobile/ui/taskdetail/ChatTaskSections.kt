package app.braid.mobile.ui.taskdetail

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.ChatConversation
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.chatConversationOf
import app.braid.mobile.domain.request.momentOfDay
import app.braid.mobile.domain.task.TaskDetail
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.ui.chat.BotState
import app.braid.mobile.ui.chat.HermesBot
import app.braid.mobile.ui.chat.ProviderMark
import java.time.Instant

/*
 * As seções do detalhe da tarefa `chat` (par do `ChatTaskDetailView` do web, spec 135 ticket 132): "Conversa", a prévia
 * que leva ao chat, e "Informações". Sem as seções do detalhe de agente (entradas, passos, sessão, registro) nem o
 * campo do agente no rodapé: a conversa continua no chat. A última linha das Informações é a chave "Pular revisão"
 * (ticket 134): a opção nasce ligada e a chave muda antes da gravação.
 */

/** O provedor da conversa: o Hermes roda pelo OpenRouter; o modo modelo vem da escolha do primeiro turno; o assistente da agenda é da Anthropic. */
internal fun chatProviderOf(task: TaskDetail): ModelProvider =
    if (task.card.hermes) ModelProvider.OpenRouter else task.card.model?.provider ?: ModelProvider.Anthropic

/**
 * "Conversa": a contagem de turnos e uma prévia de largura inteira com o primeiro pedido e, embaixo, "Continuar de onde
 * parou" com a hora da última mensagem (ou "agora"). Com um turno rodando, o passo em curso aparece entre os dois. A
 * faixa inteira abre o chat.
 */
@Composable
internal fun ChatConversationSection(
    request: AgentRequest,
    now: Instant,
    onOpenChat: () -> Unit,
) {
    val conversation = chatConversationOf(request)
    val count = "${conversation.turnCount} ${if (conversation.turnCount == 1) "turno" else "turnos"}"
    Section("Conversa", count = count) {
        ConversationStrip(conversation, now, onOpenChat)
    }
}

@Composable
private fun ConversationStrip(
    conversation: ChatConversation,
    now: Instant,
    onOpenChat: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val muted = scheme.onSurfaceVariant
    val faint = braidTokens().faint
    Column(
        Modifier
            .bleed(PAGE_MARGIN)
            .background(scheme.secondary)
            .clickable(role = Role.Button, onClick = onOpenChat)
            .semantics { contentDescription = "Continuar a conversa de onde parou" },
    ) {
        Column(Modifier.padding(horizontal = PAGE_MARGIN, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "primeiro pedido · ${momentOfDay(conversation.firstAt, now)}",
                color = faint,
                fontFamily = BraidMonoFont,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
            Text(conversation.firstText, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 22.sp)
        }
        conversation.progress?.let { progress ->
            HorizontalDivider(Modifier.padding(horizontal = PAGE_MARGIN), color = scheme.outline)
            Row(
                Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SvgIcon(
                    BraidIcons.spinner,
                    size = 14.dp,
                    color = braidTokens().warning,
                    strokeWidth = 2f,
                    modifier = Modifier.clearAndSetSemantics {},
                )
                Text(progress, color = muted, fontSize = 13.sp, lineHeight = 18.sp)
            }
        }
        HorizontalDivider(Modifier.padding(horizontal = PAGE_MARGIN), color = scheme.outline)
        Row(
            Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).padding(horizontal = PAGE_MARGIN),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "Continuar de onde parou",
                modifier = Modifier.weight(1f),
                color = scheme.onBackground,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                conversation.lastAt?.let { momentOfDay(it, now) } ?: "agora",
                color = muted,
                fontFamily = BraidMonoFont,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
            SvgIcon(
                BraidIcons.arrowRight,
                size = 16.dp,
                color = muted,
                strokeWidth = 1.75f,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    }
}

/**
 * "Informações": provedor (com o robô do Hermes ao lado), criada, atualizada, projeto, tags e a chave "Pular revisão".
 * [saving] trava a chave até a API responder; [failure] é o aviso de que a gravação falhou e a chave voltou.
 */
@Composable
internal fun ChatInfoSection(
    task: TaskDetail,
    request: AgentRequest,
    now: Instant,
    saving: Boolean = false,
    failure: String? = null,
    onToggleSkipReview: () -> Unit = {},
) {
    val provider = chatProviderOf(task)
    val moment = { instant: Instant? -> instant?.let { whenLabel(it, now) } ?: "sem data" }
    Section("Informações") {
        Column {
            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            FactRow("Provedor") { ProviderValue(provider, hermes = task.card.hermes) }
            FactRow("Criada") { FactText(moment(task.createdAt ?: request.createdAt)) }
            FactRow("Atualizada") {
                FactText(if (isOpenAgentStatus(request.status)) "agora" else moment(task.updatedAt ?: request.updatedAt))
            }
            FactRow("Projeto") { ProjectLine(task.card.project) }
            FactRow("Tags") {
                Text(
                    if (task.card.tags.isEmpty()) "sem tags" else task.card.tags.joinToString(" ") { "#$it" },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
            SkipReviewRow(request.skipReview, saving, onToggleSkipReview)
        }
        failure?.let {
            Text(
                it,
                modifier = Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Assertive },
                color = MaterialTheme.colorScheme.error,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
    }
}

/**
 * "Pular revisão": rótulo e dica à esquerda, chave de 44 x 26 dp à direita (trilha `primary` ligada, `input` desligada;
 * bolinha de 20 dp com 3 dp de folga, que anda 18 dp). A linha inteira é o alvo do toque.
 */
@Composable
private fun SkipReviewRow(
    skipReview: Boolean,
    saving: Boolean,
    onToggle: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val hint = if (skipReview) "Cada turno concluído termina revisado." else "Cada turno termina para revisar."
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 60.dp)
            .padding(vertical = 6.dp)
            .toggleable(value = skipReview, enabled = !saving, role = Role.Switch, onValueChange = { onToggle() })
            .semantics { stateDescription = if (skipReview) "Ligado" else "Desligado" },
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Pular revisão", color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
            Text(hint, color = scheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 18.sp)
        }
        val knobOffset by animateDpAsState(if (skipReview) 18.dp else 0.dp, label = "skipReviewKnob")
        Box(
            Modifier
                .size(width = 44.dp, height = 26.dp)
                .clip(CircleShape)
                .background(if (skipReview) scheme.primary else scheme.outlineVariant)
                .clearAndSetSemantics {},
        ) {
            Box(
                Modifier
                    .padding(3.dp)
                    .offset(x = knobOffset)
                    .size(20.dp)
                    .background(scheme.onPrimary, CircleShape),
            )
        }
    }
}

/** A marca do provedor, o robô do Hermes colado a ela quando a conversa é com ele, e o nome. */
@Composable
private fun ProviderValue(
    provider: ModelProvider,
    hermes: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 20.dp, height = 17.dp).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
            ProviderMark(provider, scheme.onBackground, fitIn = DpSize(17.dp, 15.dp))
        }
        if (hermes) {
            Box(
                Modifier.semantics {
                    contentDescription = "Conversa com o Hermes"
                    role = Role.Image
                },
            ) { HermesBot(BotState.Idle, size = 17.dp, plain = true) }
        }
        Text(provider.label, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
    }
}

/** A margem lateral da página: a prévia a desfaz para ir de uma borda da tela à outra. */
private val PAGE_MARGIN = 20.dp

/** Estende o conteúdo [by] para cada lado, por cima da margem do pai. */
private fun Modifier.bleed(by: Dp): Modifier =
    layout { measurable, constraints ->
        val extra = by.roundToPx()
        val width = constraints.maxWidth + 2 * extra
        val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
        layout(constraints.maxWidth, placeable.height) { placeable.place(-extra, 0) }
    }
