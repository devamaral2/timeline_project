package app.braid.mobile.ui.taskdetail

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.R
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.chat.LOCAL_READ_ONLY_TEXT
import app.braid.mobile.domain.chat.LOCAL_ROUTE_NAME
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.ChatConversation
import app.braid.mobile.domain.request.ConversationModel
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.agentLabelsOf
import app.braid.mobile.domain.request.chatConversationOf
import app.braid.mobile.domain.request.modelsOf
import app.braid.mobile.domain.request.momentOfDay
import app.braid.mobile.domain.task.TaskDetail
import app.braid.mobile.ui.chat.ProviderMark
import app.braid.mobile.ui.chat.Spinner
import app.braid.mobile.ui.project.ProjectDetailLink
import java.time.Instant

/*
 * As seções do detalhe da tarefa `chat` (par do `ChatTaskDetailView` do web, spec 135 ticket 132): "Conversa", a prévia
 * que leva ao chat, e "Informações". Sem as seções do detalhe de agente (entradas, passos, sessão, registro) nem o
 * campo do agente no rodapé: a conversa continua no chat.
 */

/**
 * "Conversa": a contagem de turnos e uma prévia de largura inteira com o primeiro pedido e, embaixo, "Continuar de onde
 * parou" com a hora da última mensagem (ou "agora"). Com um turno rodando, o passo em curso aparece entre os dois. A
 * faixa inteira abre o chat.
 */
@Composable
internal fun ChatConversationSection(
    request: AgentRequest,
    now: Instant,
    /** O chat local (ADR 0032) só se lê: a faixa diz "Ler a conversa" e a explicação fica embaixo dela. */
    local: Boolean = false,
    onOpenChat: () -> Unit,
) {
    val conversation = chatConversationOf(request)
    val count = "${conversation.turnCount} ${if (conversation.turnCount == 1) "turno" else "turnos"}"
    Section("Conversa", count = count) {
        ConversationStrip(conversation, now, local, onOpenChat)
        if (local) {
            Text(
                LOCAL_READ_ONLY_TEXT,
                modifier = Modifier.padding(top = 10.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }
    }
}

@Composable
private fun ConversationStrip(
    conversation: ChatConversation,
    now: Instant,
    local: Boolean,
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
            .semantics { contentDescription = if (local) "Ler a conversa" else "Continuar a conversa de onde parou" },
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
            HorizontalDivider(Modifier.padding(horizontal = PAGE_MARGIN), color = hairlineColor())
            Row(
                Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spinner(
                    size = 14.dp,
                    color = braidTokens().warning,
                    modifier = Modifier.clearAndSetSemantics {},
                    strokeWidth = 2f,
                )
                Text(progress, color = muted, fontSize = 13.sp, lineHeight = 18.sp)
            }
        }
        HorizontalDivider(Modifier.padding(horizontal = PAGE_MARGIN), color = hairlineColor())
        Row(
            Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).padding(horizontal = PAGE_MARGIN),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                if (local) "Ler a conversa" else "Continuar de onde parou",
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
 * "Informações": rota (só no chat local), modelos, projeto e tags; as datas ficam no Registro (`TaskRecordSection`), no fim. Cada mensagem é um
 * pedido, então uma conversa pode ter vários modelos, de provedores diferentes: um por linha. Sem saber de nenhum, a linha
 * some. A escolha de revisão da conversa (Revisada ou Guardada) mora embaixo da última resposta do chat, não aqui.
 */
@Composable
internal fun ChatInfoSection(
    task: TaskDetail,
    request: AgentRequest,
    onOpenProject: (String) -> Unit,
) {
    val models = modelsOf(request)
    val agents = agentLabelsOf(request.turns)
    Section("Informações") {
        Column {
            HorizontalDivider(color = hairlineColor())
            if (task.card.local) {
                FactRow("Rota") {
                    Text(LOCAL_ROUTE_NAME, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
                }
            }
            if (agents.isNotEmpty()) {
                FactRow("Agentes") {
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        agents.forEach {
                            Text(it, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
                        }
                    }
                }
            }
            if (models.isNotEmpty()) {
                FactRow("Modelos") {
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        models.forEach { UsedModel(it) }
                    }
                }
            }
            FactRow("Projeto") { ProjectDetailLink(task.card.project, onOpenProject) }
            FactRow("Tags") {
                Text(
                    if (task.card.tags.isEmpty()) "sem tags" else task.card.tags.joinToString(" ") { "#$it" },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}

/** Um modelo: o Hermes, quando foi ele, a marca do provedor, com o nome dele para o leitor de tela, e o nome do modelo. */
@Composable
private fun UsedModel(used: ConversationModel) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (used.hermes) HermesAgentMark()
        ProviderIcon(
            used.provider,
            Modifier.semantics {
                contentDescription = used.provider.label
                role = Role.Image
            },
        )
        ModelValue(used.provider, used.model)
    }
}

/**
 * O símbolo do Hermes Agent: o ícone do aplicativo dele (MIT, © 2025 Nous Research), a mesma imagem do web
 * (`hermes-agent-mark.tsx`). A marca é dos seus donos; aqui só diz que o Hermes fez o turno.
 */
@Composable
private fun HermesAgentMark() {
    Image(
        painterResource(R.drawable.hermes_agent),
        contentDescription = "Hermes",
        modifier = Modifier.size(17.dp).clip(RoundedCornerShape(3.dp)),
    )
}

/** A marca do provedor e o nome dele. */
@Composable
internal fun ProviderValue(provider: ModelProvider) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        ProviderIcon(provider, Modifier.clearAndSetSemantics {})
        Text(
            provider.label,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.Medium,
        )
    }
}

@Composable
private fun ProviderIcon(
    provider: ModelProvider,
    modifier: Modifier,
) {
    Box(modifier.size(width = 20.dp, height = 17.dp), contentAlignment = Alignment.Center) {
        ProviderMark(provider, MaterialTheme.colorScheme.onBackground, fitIn = DpSize(17.dp, 15.dp))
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
