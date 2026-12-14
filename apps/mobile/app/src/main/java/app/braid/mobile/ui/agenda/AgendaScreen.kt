package app.braid.mobile.ui.agenda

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
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agenda.FreeWindow
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.timeline.daysBetween
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.domain.timeline.shiftDayKey
import app.braid.mobile.ui.chat.OnEntitiesChanged
import app.braid.mobile.ui.shell.ExecutionReserveSpacer
import app.braid.mobile.ui.shell.MainTab
import app.braid.mobile.ui.shell.PublishSectionMenu
import app.braid.mobile.ui.shell.SectionChoice
import app.braid.mobile.ui.shell.SectionMenuModel
import app.braid.mobile.ui.shell.SectionSearch
import app.braid.mobile.ui.shell.SectionSetting
import app.braid.mobile.ui.shell.sectionFacets
import app.braid.mobile.ui.threads.SwipeReveal
import app.braid.mobile.ui.threads.dismissRevealOnOutsideTap
import app.braid.mobile.ui.threads.rememberSwipeReveal
import kotlinx.coroutines.delay
import java.time.Instant
import kotlin.math.abs

/** Um século de dias para cada lado de hoje: o swipe não tem borda que alguém alcance. */
private const val DAYS_EACH_SIDE = 36_500
private const val PAGE_COUNT = DAYS_EACH_SIDE * 2 + 1
private const val SMOOTH_SCROLL_MAX_DAYS = 7

@Composable
fun AgendaScreen(
    onOpenTask: (String) -> Unit = {},
    /** O toque numa janela livre: o chat (ticket 12) abre uma conversa nova com ela anexada. */
    onPlanFreeWindow: (FreeWindow) -> Unit = {},
    viewModel: AgendaViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // O primeiro ON_RESUME é o de abrir a tela, e o ViewModel já leu a semana ao nascer.
    var firstResume by remember { mutableStateOf(true) }
    LifecycleResumeEffect(Unit) {
        if (firstResume) firstResume = false else viewModel.onResume()
        onPauseOrDispose { }
    }
    // Um pedido do chat que mexeu em tarefas relê a agenda, sem trocar a tela pelo esqueleto.
    OnEntitiesChanged { viewModel.onResume() }
    AgendaContent(
        state = state,
        onSelectDay = viewModel::selectDay,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onChangeStatus = viewModel::swipe,
        onOpenTask = onOpenTask,
        onVisibleDay = viewModel::showVisibleDay,
        onExtend = viewModel::extend,
        onPlanFreeWindow = onPlanFreeWindow,
    )
    // O menu da seção (tocar de novo na aba Agenda): as fichas e a busca estreitam as tarefas já lidas.
    PublishSectionMenu(
        tab = MainTab.Agenda,
        model =
            SectionMenuModel(
                facets = sectionFacets(state.facetRows, viewModel::toggleFacet),
                settings =
                    listOf(
                        SectionSetting.Segment(
                            label = "Visualização",
                            options =
                                listOf(
                                    SectionChoice("Por dia", state.mode == AgendaMode.Day) { viewModel.setMode(AgendaMode.Day) },
                                    SectionChoice(
                                        "Em sequência",
                                        state.mode == AgendaMode.Sequence,
                                    ) { viewModel.setMode(AgendaMode.Sequence) },
                                ),
                        ),
                        SectionSetting.Switch(
                            label = "Tempo livre",
                            on = state.showFreeTime,
                            onToggle = { viewModel.setFreeTime(!state.showFreeTime) },
                        ),
                    ),
                search = SectionSearch(label = "Buscar na agenda", value = state.search, onChange = viewModel::search),
                filtered = state.narrowed,
                onClear = viewModel::clearFilters,
            ),
    )
}

@Composable
fun AgendaContent(
    state: AgendaUiState,
    onSelectDay: (String) -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onChangeStatus: (TaskCard, TaskStatus?) -> Unit,
    onOpenTask: (String) -> Unit,
    onVisibleDay: (String) -> Unit,
    onExtend: (AgendaEdge) -> Unit,
    onPlanFreeWindow: (FreeWindow) -> Unit,
) {
    // O dia da página central é o de quando a tela abriu: de lá cada página é um dia a mais ou a menos.
    val anchorDay = rememberSaveable { state.todayKey }
    var monthOpen by rememberSaveable { mutableStateOf(false) }
    // Uma linha aberta pelo "segurar" por vez; tocar fora dela a fecha.
    val reveal = rememberSwipeReveal()

    fun choose(dayKey: String) {
        monthOpen = false
        onSelectDay(dayKey)
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .dismissRevealOnOutsideTap(reveal),
    ) {
        Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text(
                text = agendaHeading(state.selectedDay).uppercase(),
                modifier = Modifier.padding(top = 14.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                letterSpacing = 0.08.em,
            )
            Column(Modifier.padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (monthOpen) {
                    MonthPicker(
                        selectedDay = state.selectedDay,
                        todayKey = state.todayKey,
                        onSelect = ::choose,
                        onClose = { monthOpen = false },
                    )
                } else {
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        MonthToggle(
                            label = monthName(state.selectedDay, state.todayKey),
                            expanded = false,
                            onClick = { monthOpen = true },
                        )
                        // A hora de agora só no dia de hoje, no "Por dia".
                        if (state.mode == AgendaMode.Day && state.selectedDay == state.todayKey) ClockPill()
                    }
                    // Em sequência não há faixa da semana: a lista contínua é o calendário.
                    if (state.mode == AgendaMode.Day) {
                        WeekStrip(selectedDay = state.selectedDay, todayKey = state.todayKey, onSelect = ::choose)
                    }
                }
            }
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
        when (state.mode) {
            AgendaMode.Day ->
                // Puxar para recarregar só no "Por dia"; durante o esqueleto o gesto fica de fora.
                BraidPullToRefresh(
                    refreshing = state.refreshing,
                    onRefresh = onRefresh,
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    enabled = state.load != AgendaLoad.Loading,
                ) {
                    DayPager(
                        state = state,
                        anchorDay = anchorDay,
                        onSelectDay = onSelectDay,
                        onRetry = onRetry,
                        reveal = reveal,
                        onChangeStatus = onChangeStatus,
                        onOpenTask = onOpenTask,
                        onPlanFreeWindow = onPlanFreeWindow,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            AgendaMode.Sequence ->
                AgendaSequence(
                    state = state,
                    onVisibleDay = onVisibleDay,
                    onExtend = onExtend,
                    onRetry = onRetry,
                    reveal = reveal,
                    onChangeStatus = onChangeStatus,
                    onOpenTask = onOpenTask,
                    onPlanFreeWindow = onPlanFreeWindow,
                    modifier = Modifier.fillMaxWidth().weight(1f),
                )
        }
    }
}

/** "Agora · 14:05" na pílula da marca, ao lado do mês; a hora anda de minuto em minuto. */
@Composable
private fun ClockPill() {
    val now by produceState(Instant.now()) {
        while (true) {
            delay(MILLIS_PER_MINUTE - System.currentTimeMillis() % MILLIS_PER_MINUTE)
            value = Instant.now()
        }
    }
    val tokens = braidTokens()
    Text(
        text = "Agora · ${formatTime(now)}",
        modifier =
            Modifier
                .background(tokens.brandSoft, RoundedCornerShape(percent = 50))
                .padding(horizontal = 8.dp, vertical = 2.dp),
        color = tokens.brandAccent,
        fontFamily = BraidMonoFont,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        maxLines = 1,
    )
}

private const val MILLIS_PER_MINUTE = 60_000L

/** O carrossel de dias do modo "Por dia": um dia por página, o swipe escolhe o dia. */
@Composable
private fun DayPager(
    state: AgendaUiState,
    anchorDay: String,
    onSelectDay: (String) -> Unit,
    onRetry: () -> Unit,
    reveal: SwipeReveal,
    onChangeStatus: (TaskCard, TaskStatus?) -> Unit,
    onOpenTask: (String) -> Unit,
    onPlanFreeWindow: (FreeWindow) -> Unit,
    modifier: Modifier = Modifier,
) {
    val pager = rememberPagerState(initialPage = pageOf(anchorDay, state.selectedDay)) { PAGE_COUNT }
    val currentOnSelectDay by rememberUpdatedState(onSelectDay)
    DaySwipeSync(pager, anchorDay, state.selectedDay) { currentOnSelectDay(it) }
    HorizontalPager(state = pager, modifier = modifier, key = { it }) { page ->
        val dayKey = dayKeyAt(anchorDay, page)
        val bottomInset = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 120.dp + bottomInset),
        ) {
            AgendaDay(
                dayKey = dayKey,
                rows = state.rowsOn(dayKey),
                load = state.load,
                now = state.now,
                onRetry = onRetry,
                reveal = reveal,
                arriving = state.arriving,
                onChangeStatus = onChangeStatus,
                onOpenTask = onOpenTask,
                onPlanFreeWindow = onPlanFreeWindow,
            )
            ExecutionReserveSpacer()
        }
    }
}

/** Mantém o carrossel e o dia escolhido juntos: o swipe escolhe o dia, e escolher um dia leva o carrossel até ele. */
@Composable
private fun DaySwipeSync(
    pager: PagerState,
    anchorDay: String,
    selectedDay: String,
    onSwipeSettled: (String) -> Unit,
) {
    LaunchedEffect(selectedDay) {
        val target = pageOf(anchorDay, selectedDay)
        when {
            pager.currentPage == target -> Unit
            abs(pager.currentPage - target) <= SMOOTH_SCROLL_MAX_DAYS -> pager.animateScrollToPage(target)
            else -> pager.scrollToPage(target)
        }
    }
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.collect { onSwipeSettled(dayKeyAt(anchorDay, it)) }
    }
}

private const val CENTER_PAGE = DAYS_EACH_SIDE

private fun pageOf(
    anchorDay: String,
    dayKey: String,
): Int = (CENTER_PAGE + daysBetween(anchorDay, dayKey)).coerceIn(0, PAGE_COUNT - 1)

private fun dayKeyAt(
    anchorDay: String,
    page: Int,
): String = shiftDayKey(anchorDay, page - CENTER_PAGE)
