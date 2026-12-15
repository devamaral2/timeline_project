package app.braid.mobile.ui.tasks

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.swipe.SwipeTone
import app.braid.mobile.domain.task.SubtaskTree
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.TaskTab
import app.braid.mobile.domain.task.showsSeriesRule
import app.braid.mobile.ui.agenda.ListSkeleton
import app.braid.mobile.ui.chat.OnEntitiesChanged
import app.braid.mobile.ui.shell.ExecutionReserveSpacer
import app.braid.mobile.ui.shell.MainTab
import app.braid.mobile.ui.shell.PublishSectionMenu
import app.braid.mobile.ui.shell.SectionMenuModel
import app.braid.mobile.ui.shell.SectionSearch
import app.braid.mobile.ui.shell.sectionFacets
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import java.time.Instant

/**
 * A lista de Tarefas: só as tarefas de pessoa com status, numa faixa de abas por status (Em aberto, Reservadas, Feitas e
 * Canceladas, cada uma com o glifo e a contagem, sem nome, e as quatro listas lado a lado como páginas: arrastar a faixa ou uma borda da tela troca de aba; uma aberta por vez, e a tela entra em Em aberto sem lembrar a escolha). A tarefa
 * Sem status não aparece aqui: mora na Agenda. O status muda pelos gestos da linha, com paradas (ADR 0047, spec "Deslizar com
 * paradas"): a linha que mudou fecha no lugar, já com o glifo novo, e só então sai da aba. As conversas e as tarefas agendadas dos agentes não são tarefa e não estão aqui (ticket #354, critério 1):
 * moram em Execuções, e o que o agente ainda faz está na gaveta de execução do shell.
 */
@Composable
fun TasksScreen(
    onNewTask: () -> Unit,
    onOpenTask: (String) -> Unit = {},
    onOpenCard: (TaskCard) -> Unit = { onOpenTask(it.id) },
    /** O atalho "Execuções": o histórico das execuções de agente, onde moram as conversas e as tarefas agendadas. */
    onOpenRuns: () -> Unit = {},
    viewModel: TasksViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // O primeiro ON_RESUME é o de abrir a tela, e o ViewModel já leu a lista ao nascer.
    var firstResume by remember { mutableStateOf(true) }
    LifecycleResumeEffect(Unit) {
        if (firstResume) firstResume = false else viewModel.onResume()
        onPauseOrDispose { }
    }
    // Um pedido do chat que mexeu em tarefas relê a lista.
    OnEntitiesChanged { viewModel.onResume() }
    // Puxar para recarregar: fora da primeira leitura (o esqueleto); o erro dela também puxa, como "Tentar de novo".
    BraidPullToRefresh(
        refreshing = state.refreshing,
        onRefresh = viewModel::pull,
        modifier = Modifier.fillMaxSize(),
        enabled = state.cards != null || state.failed,
        indicatorModifier = Modifier.windowInsetsPadding(WindowInsets.statusBars),
    ) {
        TasksContent(
            state = state,
            onStatusClick = viewModel::openStatusPicker,
            onSwipeCommit = viewModel::swipeCommit,
            onSwipeChange = viewModel::swipeChange,
            onSwipeLeave = viewModel::swipeLeave,
            onToggleSubtasks = viewModel::toggleSubtasks,
            onRetry = viewModel::retry,
            onClearFilters = viewModel::clearFilters,
            onNewTask = onNewTask,
            onOpenTask = onOpenTask,
            onOpenCard = onOpenCard,
            onOpenRuns = onOpenRuns,
        )
    }
    state.statusPicker?.let { card ->
        TaskStatusSheet(
            taskName = card.name,
            longRunning = card.longRunning,
            hasStartDate = card.startedAt != null,
            current = card.status,
            onPick = viewModel::chooseStatus,
            onDismiss = viewModel::dismissStatusPicker,
        )
    }
    // O menu da seção (tocar de novo na aba Tarefas): as fichas e a busca. Com ficha escolhida, o título diz quantas passaram.
    PublishSectionMenu(
        tab = MainTab.Tasks,
        model =
            SectionMenuModel(
                count =
                    if (state.cards == null) {
                        null
                    } else if (state.facetsOn) {
                        state.rows.size
                    } else {
                        state.openCount
                    },
                total = if (state.cards != null && state.facetsOn) state.listed.size else null,
                facets = sectionFacets(state.facetRows, viewModel::toggleFacet),
                search = SectionSearch(label = "Buscar nas tarefas", value = state.typed, onChange = viewModel::search),
                filtered = state.activeFilters > 0,
                onClear = viewModel::clearFilters,
            ),
    )
}

@Composable
fun TasksContent(
    state: TasksUiState,
    onStatusClick: (TaskCard) -> Unit,
    onSwipeCommit: (TaskCard, TaskStatus) -> Unit,
    onSwipeChange: (TaskCard, TaskStatus) -> Unit,
    onSwipeLeave: (TaskCard) -> Unit,
    onToggleSubtasks: (String) -> Unit,
    onRetry: () -> Unit,
    onClearFilters: () -> Unit,
    onNewTask: () -> Unit,
    onOpenTask: (String) -> Unit = {},
    onOpenCard: (TaskCard) -> Unit = { onOpenTask(it.id) },
    onOpenRuns: () -> Unit = {},
) {
    val bottomInset = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        Text(
            text = "Tarefas".uppercase(),
            modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 10.dp).semantics { heading() },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
        )
        // O que os agentes fazem (as conversas, as execuções e as tarefas agendadas) vive fora da lista: o atalho leva a Execuções.
        Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
            UnderlinedAction("Execuções", onClick = onOpenRuns)
        }
        state.notice?.let { notice ->
            Text(
                text = notice,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Assertive },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
        }
        if (state.failed || state.cards == null || state.isEmpty) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, bottom = 120.dp + bottomInset),
            ) {
                when {
                    state.failed -> LoadFailed(onRetry)
                    state.cards == null -> LoadingList()
                    state.activeFilters > 0 ->
                        EmptyList(
                            title = "Nenhuma tarefa passou no filtro",
                            text = "Nada combina com os filtros escolhidos.",
                            action = "Limpar filtros",
                            onAction = onClearFilters,
                        )
                    else ->
                        EmptyList(
                            title = "Nenhuma tarefa por aqui",
                            text = "Crie a primeira tarefa para começar a organizar o seu dia.",
                            action = "Nova tarefa",
                            onAction = onNewTask,
                        )
                }
                // A gaveta de execução, quando há, ocupa o pé da tela: a última linha continua alcançável acima dela.
                ExecutionReserveSpacer()
            }
        } else {
            val look = TASK_TAB_STRIP
            val tones = taskTabTones()
            StatusPager(
                tabs =
                    state.tabs.map {
                        val (icon, stroke) = look.getValue(it.tab)
                        StatusTab(it.tab, it.tab.title, icon, stroke, it.count, tones.getValue(it.tab))
                    },
                modifier = Modifier.fillMaxWidth().weight(1f),
                landingKey = state.landing?.key,
                landingColor = state.landing?.let { swipeToneColor(it.tone) } ?: Color.Unspecified,
                bottomPadding = 120.dp + bottomInset,
            ) { index ->
                val panel = state.placedTabs.first { it.tab == TaskTab.entries[index] }
                if (panel.cards.isEmpty()) {
                    StatusTabEmpty("Nenhuma tarefa aqui.")
                } else {
                    panel.cards.forEachIndexed { rowIndex, placed ->
                        // A chave é o id (e as vezes que o gesto dela não gravou): a linha que sai não passa o estado dela para a vizinha, e
                        // só a que falhou se refaz.
                        key(placed.id, state.retries[placed.id] ?: 0) {
                            // A primeira linha não tem fio em cima: o da faixa já faz esse papel.
                            if (rowIndex > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                            TaskListRow(
                                placed = placed,
                                card = state.latest[placed.id] ?: placed,
                                tree = state.tree,
                                closedSubtasks = state.closedSubtasks,
                                now = state.now,
                                onSwipeCommit = onSwipeCommit,
                                onSwipeChange = onSwipeChange,
                                onSwipeLeave = onSwipeLeave,
                                onToggleSubtasks = onToggleSubtasks,
                                onStatusClick = onStatusClick,
                                onOpenTask = onOpenTask,
                                onOpenCard = onOpenCard,
                            )
                        }
                    }
                }
                // A gaveta de execução, quando há, ocupa o pé da tela: a última linha continua alcançável acima dela.
                ExecutionReserveSpacer()
            }
        }
    }
}

/** O glifo de cada aba e o traço dele: o do status, na cor do texto (a cor do status só aparece quando uma linha chega). */
private val TASK_TAB_STRIP: Map<TaskTab, Pair<List<SvgPart>, Float>> =
    mapOf(
        TaskTab.Open to (BraidIcons.openMark to 1.75f),
        TaskTab.Reserved to (BraidIcons.bookmark to 1.75f),
        TaskTab.Done to (BraidIcons.check to 2f),
        TaskTab.Cancelled to (BraidIcons.close to 2f),
    )

/** A cor que cada coluna toma quando a lista chega nela: o status (Em aberto fica na cor do texto). */
@Composable
private fun taskTabTones(): Map<TaskTab, Color> {
    val tokens = braidTokens()
    return mapOf(
        TaskTab.Open to MaterialTheme.colorScheme.onBackground,
        TaskTab.Reserved to tokens.warning,
        TaskTab.Done to tokens.success,
        TaskTab.Cancelled to MaterialTheme.colorScheme.error,
    )
}

/** A cor que a aba de destino toma enquanto a linha chega: a da ação do gesto. */
@Composable
internal fun swipeToneColor(tone: SwipeTone): Color =
    when (tone) {
        SwipeTone.Success -> braidTokens().success
        SwipeTone.Warning -> braidTokens().warning
        SwipeTone.Destructive -> MaterialTheme.colorScheme.error
        SwipeTone.Muted -> MaterialTheme.colorScheme.onBackground
        SwipeTone.Accent -> braidTokens().brandAccent
    }

/**
 * Uma linha da aba: o card que desliza (a regra de cada status está em `taskSwipeTargets`, lida do cartão de antes do gesto,
 * [placed]) e, logo abaixo, a gaveta de subtarefas. A linha mostra o cartão como ele é agora ([card]).
 */
@Composable
private fun TaskListRow(
    placed: TaskCard,
    card: TaskCard,
    tree: SubtaskTree,
    closedSubtasks: Set<String>,
    now: Instant,
    onSwipeCommit: (TaskCard, TaskStatus) -> Unit,
    onSwipeChange: (TaskCard, TaskStatus) -> Unit,
    onSwipeLeave: (TaskCard) -> Unit,
    onToggleSubtasks: (String) -> Unit,
    onStatusClick: (TaskCard) -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenCard: (TaskCard) -> Unit,
) {
    val subtasks = tree.subtasksOf(card.id)
    Column {
        // O gesto é da linha da tarefa: a gaveta de subtarefas fica fora dele, porque deslizar sobre uma subtarefa não pode
        // reservar, concluir ou cancelar a tarefa-mãe (e apagar as datas e os lembretes dela).
        TaskSwipeRow(
            card = placed,
            onCommit = onSwipeCommit,
            onChange = onSwipeChange,
            onLeave = { left, _ -> onSwipeLeave(left) },
        ) { struck ->
            TaskRow(
                card = card,
                now = now,
                onClick = { onOpenCard(card) },
                ruleInPlaceOfTime = showsSeriesRule(card),
                // Com subtarefas, a gaveta vem logo abaixo da linha.
                bottomPadding = if (subtasks.isEmpty()) TASK_ROW_BOTTOM_PADDING else 0.dp,
                struck = struck,
            )
        }
        if (subtasks.isNotEmpty()) {
            SubtaskDrawer(
                parent = card,
                tree = tree,
                now = now,
                closedIds = closedSubtasks,
                onToggle = onToggleSubtasks,
                onStatusClick = onStatusClick,
                onOpenTask = onOpenTask,
                modifier = Modifier.padding(top = 2.dp, bottom = 6.dp),
            )
        }
    }
}

@Composable
private fun LoadingList() {
    Column {
        ListSkeleton()
        Text(
            text = "Carregando tarefas…",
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
private fun LoadFailed(onRetry: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 28.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            text = "Não foi possível carregar as tarefas.",
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        BraidPill(text = "Tentar de novo", onClick = onRetry)
    }
}

/** O estado vazio do web: caixa tracejada com o ícone, o título, o texto e um botão. */
@Composable
private fun EmptyList(
    title: String,
    text: String,
    action: String,
    onAction: () -> Unit,
) {
    val dash = MaterialTheme.colorScheme.outline
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = 8.dp)
                .drawBehind {
                    val stroke = 1.dp.toPx()
                    drawRoundRect(
                        color = dash,
                        cornerRadius = CornerRadius(14.dp.toPx()),
                        style = Stroke(width = stroke, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()))),
                    )
                }.padding(horizontal = 24.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SvgIcon(BraidIcons.listChecks, size = 32.dp, color = muted, strokeWidth = 2f, modifier = Modifier.clearAndSetSemantics {})
        Text(
            text = title,
            style = MaterialTheme.typography.headlineMedium,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        Text(
            text = text,
            modifier = Modifier.widthIn(max = 280.dp),
            color = muted,
            fontSize = 13.sp,
            lineHeight = 21.sp,
            textAlign = TextAlign.Center,
        )
        BraidPill(text = action, onClick = onAction)
    }
}
