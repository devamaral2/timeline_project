package app.braid.mobile.ui.agenda

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.domain.agenda.AgendaRow
import app.braid.mobile.domain.agenda.FreeWindow
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.ui.tasks.TaskSwipeRow
import java.time.Instant

/**
 * Os três momentos do gesto numa linha da Agenda: ao soltar (a tela grava), ao mostrar o status novo e ao terminar. Cada um diz o
 * dia da linha: a tarefa que cai em dois dias tem duas linhas, e só a do gesto aceito conta.
 */
class AgendaSwipe(
    val commit: (TaskCard, TaskStatus, String) -> Unit,
    val change: (TaskCard, TaskStatus, String) -> Unit,
    val leave: (TaskCard, TaskStatus, String) -> Unit,
)

/** O que um dia mostra: o esqueleto até chegar, o erro se a leitura falhou, o dia livre ou as linhas. */
@Composable
fun AgendaDay(
    dayKey: String,
    rows: List<AgendaRow>?,
    load: AgendaLoad,
    now: Instant,
    onRetry: () -> Unit,
    retries: Map<String, Int>,
    swipe: AgendaSwipe,
    onOpenTask: (String) -> Unit,
    onPlanFreeWindow: (FreeWindow) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxWidth()) {
        // Os dias já lidos ficam: a leitura que falhou (um puxar, por exemplo) avisa por cima deles.
        if (rows != null && load == AgendaLoad.Failed) LoadFailed(onRetry)
        when {
            rows != null && rows.isEmpty() -> FreeDay()
            rows != null -> AgendaRows(dayKey, rows, now, retries, swipe, onOpenTask, onPlanFreeWindow)
            load == AgendaLoad.Failed -> LoadFailed(onRetry)
            else -> LoadingDay()
        }
    }
}

/** As tarefas do dia e, entre elas, as janelas livres: cada janela é um alvo tocável que entrega a [FreeWindow] à tela. */
@Composable
fun AgendaRows(
    dayKey: String,
    rows: List<AgendaRow>,
    now: Instant,
    retries: Map<String, Int>,
    swipe: AgendaSwipe,
    onOpenTask: (String) -> Unit,
    onPlanFreeWindow: (FreeWindow) -> Unit,
) {
    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
    rows.forEachIndexed { index, row ->
        // A chave é o id (e as vezes que o gesto dela não gravou): a linha que sai não passa o estado dela para a vizinha, e só a que
        // falhou se refaz.
        key(if (row is AgendaRow.Task) "${row.card.id}:${retries[row.card.id] ?: 0}" else "livre-${row.startMs}") {
            // No celular o fio entre as linhas corre de ponta a ponta, como no web.
            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            when (row) {
                is AgendaRow.Task -> {
                    val card = row.card
                    TaskSwipeRow(
                        card = card,
                        onCommit = { swiped, status -> swipe.commit(swiped, status, dayKey) },
                        onChange = { swiped, status -> swipe.change(swiped, status, dayKey) },
                        onLeave = { swiped, status -> swipe.leave(swiped, status, dayKey) },
                        inAgenda = true,
                    ) {
                        AgendaLedgerRow(card = card, now = now, onClick = { onOpenTask(card.id) })
                    }
                }
                is AgendaRow.Free -> FreeTimeRow(row.slot) { onPlanFreeWindow(row.window(dayKey)) }
            }
        }
    }
}

@Composable
private fun FreeDay() {
    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
    Column(
        modifier = Modifier.fillMaxWidth().heightIn(min = 240.dp).padding(horizontal = 24.dp, vertical = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
    ) {
        Text(
            text = "Um dia livre, do seu jeito.",
            style = MaterialTheme.typography.headlineMedium,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        Text(
            text = "Sua agenda está aberta para o que faz bem a você.",
            modifier = Modifier.widthIn(max = 280.dp),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontSize = 13.sp,
            lineHeight = 21.sp,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun LoadingDay() {
    Column {
        ListSkeleton()
        Text(
            text = "Carregando sua agenda…",
            modifier = Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
        )
    }
}

@Composable
fun LoadFailed(onRetry: () -> Unit) {
    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
    Column(Modifier.fillMaxWidth().padding(vertical = 28.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            text = "Não foi possível carregar a agenda. Tente novamente.",
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        BraidPill(text = "Tentar de novo", onClick = onRetry)
    }
}

/**
 * As linhas-fantasma de uma lista que ainda não chegou: o quadrado do ícone, duas
 * barras de texto e a figura da direita, pulsando em onda de cima para baixo.
 */
@Composable
fun ListSkeleton(rows: Int = 5) {
    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
    repeat(rows) { row ->
        if (row > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outline)
        SkeletonRow(row)
    }
}

@Composable
private fun SkeletonRow(row: Int) {
    val pulse by rememberInfiniteTransition(label = "skeleton").animateFloat(
        initialValue = 0.45f,
        targetValue = 1f,
        animationSpec =
            infiniteRepeatable(
                // fora da escala: laço do esqueleto
                animation = tween(durationMillis = 600, easing = LinearEasing),
                repeatMode = RepeatMode.Reverse,
                initialStartOffset = StartOffset(row * 90),
            ),
        label = "skeletonPulse",
    )
    val bar = MaterialTheme.colorScheme.secondary
    val firstWidth = 0.62f
    val secondBar =
        when (row % 3) {
            1 -> Modifier.fillMaxWidth(0.44f)
            2 -> Modifier.fillMaxWidth(0.54f)
            else -> Modifier.width(96.dp)
        }
    Row(
        modifier = Modifier.fillMaxWidth().alpha(pulse).padding(vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(44.dp).background(bar, RoundedCornerShape(13.dp)))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.fillMaxWidth(firstWidth).height(12.dp).background(bar, RoundedCornerShape(6.dp)))
            Box(secondBar.height(10.dp).background(bar, RoundedCornerShape(5.dp)))
        }
        Box(Modifier.width(40.dp).height(12.dp).background(bar, RoundedCornerShape(6.dp)))
    }
}
