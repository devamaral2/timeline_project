package app.braid.mobile.ui.taskdetail

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.deploy.DeployLogFollow
import app.braid.mobile.domain.deploy.DeployLogLine
import app.braid.mobile.domain.deploy.DeployLogState
import app.braid.mobile.domain.deploy.DeployLogTone
import app.braid.mobile.domain.deploy.DeployStep
import app.braid.mobile.domain.deploy.deployLogMessage
import app.braid.mobile.domain.deploy.isDeployLogLive
import app.braid.mobile.ui.chat.rememberReducedMotion
import kotlinx.coroutines.launch

const val DEPLOY_LOG_FAILED_TEXT = "Não foi possível ler o log. Tentando de novo."
const val DEPLOY_LOG_LIVE_TEXT = "Ao vivo"
const val DEPLOY_LOG_FOLLOW_TEXT = "Seguir automaticamente"
const val DEPLOY_LOG_JUMP_TEXT = "Ir para o final"

/** O nome da região do log para o leitor de tela (`Log de <etapa>`). */
fun deployLogRegionName(step: DeployStep): String = "Log de ${step.name}"

private val LogShape = RoundedCornerShape(14.dp)
private val LogBodyMaxHeight = 300.dp
private val TimeColumnWidth = 52.dp
private val TrackWidth = 40.dp
private val TrackHeight = 24.dp
private val ThumbSize = 18.dp
private val ThumbInset = 3.dp
private val TouchTarget = 44.dp

/**
 * O log da etapa escolhida, dentro da gaveta aberta e abaixo da lista de etapas (ADR 0031): um cartão com o cabeçalho (nome da
 * etapa e "Ao vivo"), o corpo em mono sobre `secondary` com as cores do terminal no tom do tema e a hora de cada pedaço, e o
 * rodapé com "Seguir automaticamente" e "Ir para o final". O chamador põe o painel sob uma `key` da etapa: o seguir e a
 * rolagem recomeçam a cada etapa.
 */
@Composable
internal fun DeployLogPanel(
    step: DeployStep,
    log: DeployLogView?,
) {
    // Um log de outra etapa (a troca ainda não chegou) vale como nenhum.
    val view = log?.takeIf { it.stepId == step.id }
    val lines = view?.lines.orEmpty()
    val message =
        deployLogMessage(
            step = step,
            state = view?.state ?: DeployLogState(),
            loaded = view?.loaded == true,
            failed = view?.failed == true,
            hasLines = lines.isNotEmpty(),
        )
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var follow by remember { mutableStateOf(DeployLogFollow.INITIAL) }
    val scheme = MaterialTheme.colorScheme

    val connection =
        remember(listState) {
            object : NestedScrollConnection {
                override fun onPreScroll(
                    available: Offset,
                    source: NestedScrollSource,
                ): Offset {
                    if (source == NestedScrollSource.UserInput) {
                        follow = DeployLogFollow.afterUserScroll(follow, available.y, listState.canScrollBackward)
                    }
                    return Offset.Zero
                }
            }
        }

    // Seguindo, o fim do log fica à vista a cada texto novo; o salto do próprio painel não passa pela rolagem do dedo.
    LaunchedEffect(follow, view?.state?.nextOffset, lines.size) {
        if (follow && lines.isNotEmpty()) listState.scrollToEnd(lines.lastIndex)
    }

    Column(
        Modifier
            .fillMaxWidth()
            .clip(LogShape)
            .background(scheme.surface)
            .border(BorderStroke(1.dp, scheme.outline), LogShape)
            .semantics { contentDescription = deployLogRegionName(step) },
    ) {
        LogHeader(step, view?.running)
        HorizontalDivider(color = scheme.outline)
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(max = LogBodyMaxHeight)
                .background(scheme.secondary),
        ) {
            if (lines.isEmpty()) {
                if (message != null) {
                    Text(message, modifier = Modifier.padding(12.dp), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().nestedScroll(connection),
                    state = listState,
                    contentPadding = PaddingValues(12.dp),
                ) {
                    itemsIndexed(lines) { _, line -> LogLine(line) }
                }
            }
        }
        if (view?.failed == true) {
            Text(
                DEPLOY_LOG_FAILED_TEXT,
                modifier = Modifier.padding(start = 12.dp, end = 12.dp, top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
                color = braidTokens().warning,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
        }
        HorizontalDivider(color = scheme.outline)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FollowSwitch(follow) { follow = DeployLogFollow.afterToggle(follow) }
            JumpToEnd {
                follow = DeployLogFollow.afterJumpToEnd()
                scope.launch { if (lines.isNotEmpty()) listState.scrollToEnd(lines.lastIndex) }
            }
        }
    }
}

/**
 * Leva a vista à borda final do último item. `scrollToItem` põe o começo do item no topo da janela: uma última linha que
 * quebra em várias linhas (mais alta que o corpo) mostraria o começo dela, não o texto mais novo. O deslocamento seguinte
 * para no fim do conteúdo, então uma última linha curta fica como estava.
 */
private suspend fun LazyListState.scrollToEnd(lastIndex: Int) {
    scrollToItem(lastIndex)
    scrollBy(TRAILING_SCROLL_PX)
}

/** Maior que qualquer item do log (o teto é 64 KiB de texto por pedaço): a rolagem para sozinha no fim do conteúdo. */
private const val TRAILING_SCROLL_PX = 1_000_000f

/** O nome da etapa em mono e, só enquanto ela roda, "Ao vivo" com o ponto que pulsa (parado com as animações desligadas). */
@Composable
private fun LogHeader(
    step: DeployStep,
    readSaysRunning: Boolean?,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            step.name.uppercase(),
            modifier = Modifier.weight(1f),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        if (isDeployLogLive(step, readSaysRunning)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                LiveDot()
                Text(DEPLOY_LOG_LIVE_TEXT, color = braidTokens().brandAccent, fontSize = 12.sp, lineHeight = 16.sp)
            }
        }
    }
}

@Composable
private fun LiveDot() {
    val reduced = rememberReducedMotion()
    val alpha =
        if (reduced) {
            1f
        } else {
            val pulse by rememberInfiniteTransition(label = "deployLive").animateFloat(
                initialValue = 1f,
                targetValue = LIVE_DIM_ALPHA,
                animationSpec =
                    infiniteRepeatable(
                        // fora da escala: laço do ponto "Ao vivo" (1,6 s por ciclo, como o do web)
                        animation = tween(durationMillis = 800, easing = FastOutSlowInEasing),
                        repeatMode = RepeatMode.Reverse,
                    ),
                label = "deployLivePulse",
            )
            pulse
        }
    Box(Modifier.size(8.dp).alpha(alpha).background(braidTokens().brand, CircleShape))
}

private const val LIVE_DIM_ALPHA = 0.35f

/** Uma linha do log: a coluna da hora (só na primeira linha de cada pedaço) e o texto com um tom por trecho. */
@Composable
private fun LogLine(line: DeployLogLine) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val plain = scheme.onBackground
    val success = tokens.success
    val warning = tokens.warning
    val failure = scheme.error
    val dim = scheme.onSurfaceVariant
    val text =
        remember(line, plain, success, warning, failure, dim) {
            buildAnnotatedString {
                line.segments.forEach { segment ->
                    val color =
                        when (segment.tone) {
                            DeployLogTone.Plain -> plain
                            DeployLogTone.Success -> success
                            DeployLogTone.Warning -> warning
                            DeployLogTone.Failure -> failure
                            DeployLogTone.Dim -> dim
                        }
                    withStyle(SpanStyle(color = color)) { append(segment.text) }
                }
            }
        }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            line.time.orEmpty(),
            modifier = Modifier.width(TimeColumnWidth),
            color = tokens.faint,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 18.sp,
        )
        Text(
            text,
            modifier = Modifier.weight(1f),
            color = plain,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            minLines = 1,
        )
    }
}

/** A chave "Seguir automaticamente": uma `Switch` com estado para o leitor de tela; a trilha fica `primary` ligada e `input` desligada. */
@Composable
private fun FollowSwitch(
    on: Boolean,
    onToggle: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val reduced = rememberReducedMotion()
    val travel = TrackWidth - ThumbSize - ThumbInset * 2
    val thumbOffset by animateDpAsState(
        targetValue = if (on) ThumbInset + travel else ThumbInset,
        animationSpec = if (reduced) snap() else tween(Motion.DURATION_FAST_MS),
        label = "followThumb",
    )
    Row(
        Modifier
            .defaultMinSize(minHeight = TouchTarget)
            .toggleable(value = on, role = Role.Switch, onValueChange = { onToggle() }),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(TrackWidth, TrackHeight)
                .clip(CircleShape)
                .background(if (on) scheme.primary else scheme.outlineVariant),
        ) {
            Box(
                Modifier
                    .offset(x = thumbOffset, y = ThumbInset)
                    .size(ThumbSize)
                    .background(scheme.surface, CircleShape),
            )
        }
        Text(DEPLOY_LOG_FOLLOW_TEXT, color = scheme.onBackground, fontSize = 13.sp, lineHeight = 18.sp)
    }
}

@Composable
private fun JumpToEnd(onClick: () -> Unit) {
    Box(
        Modifier
            .defaultMinSize(minHeight = TouchTarget)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            DEPLOY_LOG_JUMP_TEXT,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}
