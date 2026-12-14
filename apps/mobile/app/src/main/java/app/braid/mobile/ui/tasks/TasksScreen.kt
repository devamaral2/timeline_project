package app.braid.mobile.ui.tasks

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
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
import app.braid.mobile.core.designsystem.braidTokens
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
import app.braid.mobile.ui.threads.SwipeReveal
import app.braid.mobile.ui.threads.dismissRevealOnOutsideTap
import app.braid.mobile.ui.threads.rememberSwipeReveal
import java.time.Instant

/**
 * A lista de Tarefas: só as tarefas de pessoa, uma aba por status (Em aberto, Reservadas, Feitas, Canceladas e Sem status, com a
 * contagem; a fileira rola de lado e abre em Em aberto), cada aba uma lista simples. O status muda pelos gestos da linha (ADR
 * 0047). As conversas e as tarefas agendadas dos agentes não são tarefa e não estão aqui (ticket #354, critério 1):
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
            onSelectTab = viewModel::selectTab,
            onChangeStatus = viewModel::swipe,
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
                        state.tabRows.size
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
    onSelectTab: (TaskTab) -> Unit,
    onChangeStatus: (TaskCard, TaskStatus?) -> Unit,
    onToggleSubtasks: (String) -> Unit,
    onRetry: () -> Unit,
    onClearFilters: () -> Unit,
    onNewTask: () -> Unit,
    onOpenTask: (String) -> Unit = {},
    onOpenCard: (TaskCard) -> Unit = { onOpenTask(it.id) },
    onOpenRuns: () -> Unit = {},
) {
    val bottomInset = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    val reveal = rememberSwipeReveal()
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .dismissRevealOnOutsideTap(reveal),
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
        if (state.cards != null) TabBar(state, onSelectTab)
        state.notice?.let { notice ->
            Text(
                text = notice,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Assertive },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
        }
        Column(
            Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 120.dp + bottomInset),
        ) {
            val rows = state.tabRows
            when {
                state.failed -> LoadFailed(onRetry)
                state.cards == null -> LoadingList()
                state.rows.isEmpty() ->
                    if (state.activeFilters > 0) {
                        EmptyList(
                            title = "Nenhuma tarefa passou no filtro",
                            text = "Nada combina com os filtros escolhidos.",
                            action = "Limpar filtros",
                            onAction = onClearFilters,
                        )
                    } else {
                        EmptyList(
                            title = "Nenhuma tarefa por aqui",
                            text = "Crie a primeira tarefa para começar a organizar o seu dia.",
                            action = "Nova tarefa",
                            onAction = onNewTask,
                        )
                    }
                rows.isEmpty() -> EmptyTab(state.tab, filtered = state.activeFilters > 0)
                else ->
                    rows.forEachIndexed { index, card ->
                        // A chave é o id: a linha que sai voando e fecha não passa o estado dela para a vizinha.
                        key(card.id) {
                            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                            TaskListRow(
                                card = card,
                                tree = state.tree,
                                closedSubtasks = state.closedSubtasks,
                                now = state.now,
                                arriving = card.id in state.arriving,
                                reveal = reveal,
                                onChangeStatus = onChangeStatus,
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

/**
 * A fileira de abas (prancha "Tarefas por status"): uma por status com a contagem ao lado, rola de lado e a aba aberta tem o
 * traço embaixo. O fio fica sob a fileira inteira.
 */
@Composable
private fun TabBar(
    state: TasksUiState,
    onSelect: (TaskTab) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(top = 4.dp)) {
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            state.tabs.forEach { rows ->
                val selected = rows.tab == state.tab
                Column(
                    Modifier
                        .height(44.dp)
                        .semantics(mergeDescendants = true) {
                            this.selected = selected
                            contentDescription = "${rows.tab.title}, ${rows.count}"
                        }.clickable(role = Role.Tab) { onSelect(rows.tab) },
                ) {
                    Row(
                        Modifier.weight(1f),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = rows.tab.title,
                            color = if (selected) scheme.onBackground else scheme.onSurfaceVariant,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium,
                            lineHeight = 18.sp,
                            maxLines = 1,
                            softWrap = false,
                        )
                        Text(
                            text = rows.count.toString(),
                            color = braidTokens().faint,
                            fontFamily = BraidMonoFont,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                        )
                    }
                    Box(Modifier.fillMaxWidth().height(2.dp).background(if (selected) scheme.onBackground else Color.Transparent))
                }
            }
        }
        HorizontalDivider(color = scheme.outline)
    }
}

/** Uma linha da aba: o card que desliza (a regra de cada status está em `taskSwipeTargets`) e, logo abaixo, a gaveta de subtarefas. */
@Composable
private fun TaskListRow(
    card: TaskCard,
    tree: SubtaskTree,
    closedSubtasks: Set<String>,
    now: Instant,
    arriving: Boolean,
    reveal: SwipeReveal,
    onChangeStatus: (TaskCard, TaskStatus?) -> Unit,
    onToggleSubtasks: (String) -> Unit,
    onStatusClick: (TaskCard) -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenCard: (TaskCard) -> Unit,
) {
    val subtasks = tree.subtasksOf(card.id)
    TaskSwipeRow(card = card, arriving = arriving, reveal = reveal, onChange = onChangeStatus) {
        Column {
            TaskRow(
                card = card,
                now = now,
                onClick = { onOpenCard(card) },
                ruleInPlaceOfTime = showsSeriesRule(card),
                // Com subtarefas, a gaveta vem logo abaixo da linha.
                bottomPadding = if (subtasks.isEmpty()) TASK_ROW_BOTTOM_PADDING else 0.dp,
            )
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
}

/** A aba sem tarefa: uma linha curta, sem a caixa tracejada (esta é de quando não há tarefa nenhuma). */
@Composable
private fun EmptyTab(
    tab: TaskTab,
    filtered: Boolean,
) {
    Text(
        text = if (filtered) "Nada em ${tab.title} passou no filtro." else "Nenhuma tarefa em ${tab.title}.",
        modifier = Modifier.padding(vertical = 28.dp).semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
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
