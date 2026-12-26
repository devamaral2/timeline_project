package app.braid.mobile.ui.chat

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.chat.Replier
import app.braid.mobile.domain.chat.ReplyTexts
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.TurnOption
import app.braid.mobile.ui.picker.AgentIcon

/*
 * O Roteador na conversa (spec #509): quem respondeu, a pergunta com as opções e os agentes que olham enquanto ele escolhe
 * (`chat-reply.tsx` do web). Os ícones não têm nome acessível: quem os acompanha os diz.
 */

/** Quem respondeu, no alto da resposta, e o projeto da conversa. Com [draw], o ícone se desenha uma vez. */
@Composable
internal fun ReplyHeader(
    replier: Replier,
    project: Project? = null,
    draw: Boolean = false,
) {
    Row(
        Modifier.padding(bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AgentIcon(replier.icon, size = 20.dp, color = MaterialTheme.colorScheme.onBackground, draw = draw)
        Text(
            text = replier.name,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            lineHeight = 20.sp,
        )
        if (project != null) ProjectLine(project, markFirst = true)
    }
}

/** O rodapé de uma resposta: "claude haiku 5.5 · médio · anthropic" (ou "aguardando resposta"), em mono. */
@Composable
internal fun ReplyFooter(text: String) {
    Text(
        text = text,
        modifier = Modifier.padding(top = 8.dp),
        color = braidTokens().faint,
        fontFamily = BraidMonoFont,
        fontSize = 11.sp,
        lineHeight = 16.sp,
    )
}

private val OptionShape = RoundedCornerShape(14.dp)

/** Até onde o nome de quem atende vai na linha de uma opção. */
private const val WHO_MAX = 0.38f

/**
 * A pergunta do Roteador: o texto e as respostas prontas, com quem atende cada uma. Respondida, as opções ficam como
 * histórico, com a escolhida marcada; sem [onAnswer] elas não aceitam o toque.
 */
@Composable
internal fun RouterQuestion(
    question: String,
    options: List<TurnOption>,
    reply: String?,
    onAnswer: ((String) -> Unit)?,
) {
    val scheme = MaterialTheme.colorScheme
    Text(text = question, color = scheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp)
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        val who = maxWidth * WHO_MAX
        Column(
            Modifier.semantics { contentDescription = ReplyTexts.OPTIONS },
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (option in options) {
                val chosen = reply != null && option.text.trim() == reply
                val color = if (reply == null || chosen) scheme.onBackground else scheme.onSurfaceVariant
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 52.dp)
                        .clip(OptionShape)
                        .background(scheme.surface)
                        .border(1.dp, if (chosen) scheme.onBackground else scheme.outline, OptionShape)
                        .clickable(enabled = onAnswer != null, role = Role.Button) { onAnswer?.invoke(option.id) }
                        // Só a respondida diz qual foi a escolhida.
                        .semantics { if (reply != null) selected = chosen }
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AgentIcon(option.agent?.icon ?: "conversation", size = 22.dp, color = color)
                    Text(
                        text = option.text,
                        modifier = Modifier.weight(1f),
                        color = color,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Medium,
                        lineHeight = 22.sp,
                    )
                    Text(
                        text = option.agent?.name ?: ReplyTexts.CONVERSATION,
                        modifier = Modifier.widthIn(max = who),
                        color = scheme.onSurfaceVariant,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        textAlign = TextAlign.End,
                    )
                }
            }
        }
    }
}

/** Quanto dura uma volta da fila de agentes, o intervalo entre um e o seguinte e a parte da volta em que cada um olha. */
private const val LOOK_MS = 1_600
private const val LOOK_STAGGER = 0.25f
private const val LOOK_SPAN = 0.3f

/**
 * A linha de status enquanto o Roteador escolhe: o ícone dele, o texto e os agentes que recebem pedidos, que olham em fila.
 * A fila é só desenho: o leitor de tela ouve o texto, uma vez.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChoosingAgentLine(agents: AgentActions?) {
    val scheme = MaterialTheme.colorScheme
    val state = agents?.state?.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { agents?.onLoad?.invoke() }
    val receivers =
        state
            ?.value
            ?.data
            ?.agents
            .orEmpty()
            .filter { it.kind == PersonAgentKind.Receiver }
    val turn = if (rememberReducedMotion()) null else rememberLookTurn()
    Row(
        Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(start = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AgentIcon("router", size = 20.dp, color = scheme.onBackground)
        Text(
            text = ReplyTexts.CHOOSING,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            color = scheme.onBackground,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            lineHeight = 20.sp,
        )
        FlowRow(
            Modifier.weight(1f).padding(start = 8.dp).clearAndSetSemantics {},
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            receivers.forEachIndexed { index, agent ->
                // O desenho tem quatro atrasos; do quinto em diante a fila recomeça.
                val lift = turn?.value?.let { lookLift(it - (index % 4) * LOOK_STAGGER) } ?: 0f
                AgentIcon(
                    agent.icon,
                    Modifier.graphicsLayer { translationY = -3.dp.toPx() * lift },
                    size = 20.dp,
                    color = lerp(scheme.onSurfaceVariant, scheme.onBackground, lift),
                )
            }
        }
    }
}

@Composable
private fun rememberLookTurn(): State<Float> =
    rememberInfiniteTransition(label = "look").animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        // fora da escala
        animationSpec = infiniteRepeatable(tween(LOOK_MS, easing = LinearEasing), RepeatMode.Restart),
        label = "look",
    )

/** Quanto o ícone está erguido (0 a 1) no ponto [turn] da volta: sobe até o meio do trecho dele e desce. */
private fun lookLift(turn: Float): Float {
    val phase = (turn + 1f) % 1f
    if (phase >= LOOK_SPAN) return 0f
    val half = LOOK_SPAN / 2f
    return FastOutSlowInEasing.transform(1f - kotlin.math.abs(phase - half) / half)
}

/**
 * As respostas que chegam com a conversa à vista: a que foi vista rodando entra uma vez. Guardado fora da lista, que desfaz e
 * refaz as linhas ao rolar.
 */
internal class ReplyEntrances {
    private val running = mutableSetOf<String>()
    private val entered = mutableSetOf<String>()

    fun running(id: String) {
        running += id
    }

    fun isNew(id: String): Boolean = id in running && id !in entered

    fun entered(id: String) {
        entered += id
    }
}

/** O progresso (0 a 1) da entrada de uma resposta nova; a que já estava na tela começa em 1. */
@Composable
internal fun rememberEntrance(fresh: Boolean): State<Float> {
    val progress = remember { Animatable(if (fresh) 0f else 1f) }
    LaunchedEffect(Unit) { progress.animateTo(1f, tween(Motion.DURATION_SLOW_MS)) }
    return progress.asState()
}
