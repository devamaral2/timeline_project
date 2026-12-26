package app.braid.mobile.ui.threads

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.core.designsystem.svgRect
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.chat.localName
import app.braid.mobile.domain.externalwrite.awaitingApprovalText
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.AWAITING_ACTIVATION_NAME
import app.braid.mobile.domain.thread.SwipeDirection
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadGroup
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.isAwaitingFirstFire
import app.braid.mobile.domain.thread.swipeTarget
import app.braid.mobile.domain.thread.threadTitle
import app.braid.mobile.ui.agentruns.taskStatus
import app.braid.mobile.ui.shell.ExecutionDrawerLayout
import app.braid.mobile.ui.shell.ExecutionReserveSpacer
import app.braid.mobile.ui.shell.PublishThreadsMenu
import app.braid.mobile.ui.shell.SectionMenuModel
import app.braid.mobile.ui.shell.SectionSearch
import app.braid.mobile.ui.shell.sectionFacets
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskedit.ActivateButton
import app.braid.mobile.ui.taskedit.ActivationFailure
import app.braid.mobile.ui.taskedit.ScheduledActivation
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.StatusPager
import app.braid.mobile.ui.tasks.StatusTab
import app.braid.mobile.ui.tasks.StatusTabEmpty
import app.braid.mobile.ui.tasks.swipeToneColor
import java.time.Instant

/**
 * As threads (ADR 0045, spec 346 e 364, e a das threads minimalistas): a lista de Execuções do web em quatro abas, na ordem
 * Aguardando revisão (a que abre), Reservadas, Rotinas e Finalizadas, cada uma com o glifo e a contagem, uma aberta por vez. No topo, a
 * gaveta de execução da barra inferior (o que anda, a mesma das outras abas). A barra tem o voltar, o título e o menu com "Nova tarefa agendada" e
 * "Nova conversa". Cada linha tem duas linhas de texto, sem ícone na frente: o título e, na ponta direita, o status da última
 * execução (nome e ícone); embaixo o projeto e a data. Tocar abre o detalhe. Arrastar para a direita até a parada finaliza e para a esquerda
 * reserva (veja [SwipeableRow]); a rotina e a agendada de uma vez não deslizam. A busca por título e as fichas de projeto moram
 * na gaveta de filtros da barra inferior (#371): a lista mantém a barra com a Agenda marcada e tocar nela abre a mesma gaveta de
 * Tarefas, Agenda e Artefatos. O filtro estreita as abas, não a gaveta.
 */
@Composable
fun ThreadsPage(
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onNewScheduled: () -> Unit,
    onNewConversation: () -> Unit,
    viewModel: ThreadsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ThreadsScreen(
        state = state,
        onBack = onBack,
        onOpen = onOpen,
        onNewScheduled = onNewScheduled,
        onNewConversation = onNewConversation,
        onSwipeCommit = viewModel::swipeCommit,
        onSwipeChange = viewModel::swipeChange,
        onSwipeLeave = viewModel::swipeLeave,
        onActivate = viewModel::activate,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onLoadMore = viewModel::loadMore,
        onClearFilters = viewModel::clearFilters,
    )
    // A gaveta de filtros da barra (tocar de novo na aba marcada): a busca por título e as fichas de projeto, a mesma de
    // Tarefas, Agenda e Artefatos. Com filtro, o título diz quantas threads passaram ("1 de 5").
    PublishThreadsMenu(
        SectionMenuModel(
            count = (state as? ThreadsUiState.Content)?.let { if (it.filtering) it.shown.size else it.threads.size },
            total = (state as? ThreadsUiState.Content)?.takeIf { it.filtering }?.threads?.size,
            facets = sectionFacets((state as? ThreadsUiState.Content)?.facetRows.orEmpty(), viewModel::toggleFacet),
            search =
                SectionSearch(
                    label = "Buscar nas execuções",
                    value = (state as? ThreadsUiState.Content)?.filter?.query.orEmpty(),
                    onChange = viewModel::search,
                ),
            filtered = (state as? ThreadsUiState.Content)?.filtering == true,
            onClear = viewModel::clearFilters,
        ),
    )
}

@Composable
internal fun ThreadsScreen(
    state: ThreadsUiState,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onNewScheduled: () -> Unit,
    onNewConversation: () -> Unit,
    onSwipeCommit: (String, ThreadSituation) -> Unit,
    onSwipeChange: (String, ThreadSituation) -> Unit,
    onSwipeLeave: (String) -> Unit,
    onActivate: (String) -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onLoadMore: () -> Unit,
    onClearFilters: () -> Unit,
) {
    val content = state as? ThreadsUiState.Content
    val bottomInset = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(
            title = "EXECUÇÕES",
            onBack = onBack,
            backDescription = "Voltar à agenda",
            menu = { close ->
                DropdownMenuItem(
                    text = { Text("Nova tarefa agendada", fontSize = 14.sp) },
                    leadingIcon = { SvgIcon(BraidIcons.calendarDays, size = 18.dp) },
                    onClick = {
                        close()
                        onNewScheduled()
                    },
                )
                DropdownMenuItem(
                    text = { Text("Nova conversa", fontSize = 14.sp) },
                    leadingIcon = { SvgIcon(BraidIcons.plus, size = 18.dp) },
                    onClick = {
                        close()
                        onNewConversation()
                    },
                )
            },
        )
        BraidPullToRefresh(
            refreshing = content?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = content != null,
        ) {
            if (content != null && content.threads.isNotEmpty() && content.shown.isNotEmpty()) {
                Column(Modifier.fillMaxSize()) {
                    // O que fica acima do seletor: o aviso. O que anda fica na gaveta de execução, acima da barra.
                    content.notice?.let {
                        Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 6.dp)) { NoticeLine(it) }
                    }
                    Groups(content, onOpen, onActivate, onSwipeCommit, onSwipeChange, onSwipeLeave, onLoadMore, bottomInset)
                    // A gaveta de execução, quando há, ocupa o pé da tela: a última linha continua alcançável acima dela.
                    ExecutionReserveSpacer()
                }
            } else {
                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        // A barra inferior fica por cima do fim da lista (é por ela que se abre a gaveta de filtros).
                        .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = ExecutionDrawerLayout.NavigationReserve + bottomInset),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    when (state) {
                        ThreadsUiState.Loading -> Message(THREADS_LOADING_TEXT)
                        ThreadsUiState.Failed -> {
                            Message(THREADS_FAILED_TEXT, alert = true)
                            BraidPill(text = "Tentar de novo", onClick = onRetry)
                        }
                        is ThreadsUiState.Content -> {
                            state.notice?.let { NoticeLine(it) }
                            if (state.threads.isEmpty()) {
                                Message("Nenhuma execução ainda. Peça algo ao assistente e acompanhe o que ele faz.")
                            } else {
                                Message("Nenhuma thread encontrada. Nada combina com a busca ou o projeto escolhido.")
                                BraidPill(text = "Limpar filtros", onClick = onClearFilters)
                                LoadMore(state, onLoadMore)
                            }
                        }
                    }
                    ExecutionReserveSpacer()
                }
            }
        }
    }
}

/** O "Carregar mais" do fim da lista, quando há outra página de threads. */
@Composable
private fun LoadMore(
    state: ThreadsUiState.Content,
    onLoadMore: () -> Unit,
) {
    if (state.nextCursor != null) {
        BraidPill(
            text = if (state.loadingMore) "Carregando…" else "Carregar mais",
            onClick = onLoadMore,
            enabled = !state.loadingMore,
        )
    }
}

/** O glifo de cada aba e o traço dele, na cor do texto (a cor da ação só aparece quando uma linha chega). */
private fun ThreadGroup.tabIcon(): Pair<List<SvgPart>, Float> =
    when (this) {
        ThreadGroup.AwaitingReview -> BraidIcons.openMark to 1.75f
        ThreadGroup.Reserved -> BraidIcons.bookmark to 1.75f
        ThreadGroup.Routines -> BraidIcons.repeat to 1.75f
        ThreadGroup.Finished -> BraidIcons.archive to 1.75f
    }

/** A cor que cada coluna toma quando a lista chega nela: Aguardando revisão fica na cor do texto. */
@Composable
private fun ThreadGroup.tabTone(): Color {
    val tokens = braidTokens()
    return when (this) {
        ThreadGroup.AwaitingReview -> MaterialTheme.colorScheme.onBackground
        ThreadGroup.Reserved -> tokens.warning
        ThreadGroup.Routines -> tokens.routine
        ThreadGroup.Finished -> tokens.success
    }
}

/**
 * As quatro situações numa faixa de glifos (spec "Deslizar com paradas", canvas "1 · Glifos"), cada uma com o glifo e a contagem,
 * sem nome, e as quatro listas lado a lado como páginas: arrastar a faixa ou uma borda da tela troca de situação, e o meio da
 * lista é da linha. A tela entra em Aguardando revisão e não lembra a escolha. O painel é a lista da situação, com a linha de vazio
 * quando não há thread nela. A thread de saída fica no painel e na posição de antes até a animação terminar.
 */
@Composable
private fun ColumnScope.Groups(
    state: ThreadsUiState.Content,
    onOpen: (String) -> Unit,
    onActivate: (String) -> Unit,
    onSwipeCommit: (String, ThreadSituation) -> Unit,
    onSwipeChange: (String, ThreadSituation) -> Unit,
    onSwipeLeave: (String) -> Unit,
    onLoadMore: () -> Unit,
    bottomInset: Dp,
) {
    val counts = state.groups
    StatusPager(
        tabs =
            ThreadGroup.entries.map { group ->
                val (icon, stroke) = group.tabIcon()
                StatusTab(group, group.title, icon, stroke, counts[group].orEmpty().size, group.tabTone())
            },
        modifier = Modifier.fillMaxWidth().weight(1f),
        landingKey = state.landing?.key,
        landingColor = state.landing?.let { swipeToneColor(it.tone) } ?: Color.Unspecified,
        // A barra inferior fica por cima do fim da lista (é por ela que se abre a gaveta de filtros).
        bottomPadding = ExecutionDrawerLayout.NavigationReserve + bottomInset,
    ) { index ->
        val panel = state.placedGroups[ThreadGroup.entries[index]].orEmpty()
        if (panel.isEmpty()) {
            StatusTabEmpty("Nenhuma thread aqui.")
        } else {
            Column {
                panel.forEachIndexed { rowIndex, placed ->
                    // A chave é o id (e as vezes que o gesto dela não gravou): a linha que sai não passa o estado dela para a vizinha, e
                    // só a que falhou se refaz.
                    key(placed.id, state.retries[placed.id] ?: 0) {
                        ThreadListRow(
                            placed = placed,
                            thread = state.latest[placed.id] ?: placed,
                            project = state.projects[placed.projectId],
                            now = state.now,
                            // A primeira linha não tem fio em cima: o da faixa já faz esse papel.
                            topDivider = rowIndex > 0,
                            onOpen = { onOpen(placed.id) },
                            activation = state.activations[placed.id],
                            onActivate = { onActivate(placed.id) },
                            approvals = state.approvals[placed.id] ?: 0,
                            onSwipeCommit = onSwipeCommit,
                            onSwipeChange = onSwipeChange,
                            onSwipeLeave = onSwipeLeave,
                        )
                    }
                }
            }
        }
        LoadMore(state, onLoadMore)
    }
}

/**
 * Uma thread da lista: a thread comum desliza e a rotina (e a agendada de uma vez) fica parada. As paradas saem de
 * [swipeTarget] aplicado à thread de antes do gesto ([placed]), a mesma regra do ViewModel; a linha mostra a thread como ela é
 * agora ([thread]).
 */
@Composable
private fun ThreadListRow(
    placed: Thread,
    thread: Thread,
    project: Project?,
    now: Instant,
    topDivider: Boolean,
    onOpen: () -> Unit,
    activation: ScheduledActivation?,
    onActivate: () -> Unit,
    approvals: Int,
    onSwipeCommit: (String, ThreadSituation) -> Unit,
    onSwipeChange: (String, ThreadSituation) -> Unit,
    onSwipeLeave: (String) -> Unit,
) {
    val rightTarget = swipeTarget(placed, SwipeDirection.Right)
    val leftTarget = swipeTarget(placed, SwipeDirection.Left)
    if (rightTarget == null && leftTarget == null) {
        // A tarefa agendada não desliza: só aqui a linha pode aguardar a ativação.
        ThreadRow(thread, project, now, topDivider, onOpen, approvals, activation, onActivate)
    } else {
        SwipeableRow(
            right = listOfNotNull(rightTarget).map { SwipeStop(it, swipeVisual(it)) },
            left = listOfNotNull(leftTarget).map { SwipeStop(it, swipeVisual(it)) },
            onCommit = { onSwipeCommit(placed.id, it) },
            onChange = { onSwipeChange(placed.id, it) },
            onLeave = { onSwipeLeave(placed.id) },
        ) {
            ThreadRow(thread, project, now, topDivider, onOpen, approvals)
        }
    }
}

/**
 * Uma thread, em duas linhas e sem ícone na frente (o grupo já diz a situação): o título com reticências e, na ponta direita, o
 * status (nome e ícone); embaixo o projeto e a data. A linha toda abre o detalhe. A tarefa agendada que aguarda ativação
 * (ADR 0081) troca o status pela frase embaixo do título e ganha o "Ativar", fora do toque da linha.
 */
@Composable
private fun ThreadRow(
    thread: Thread,
    project: Project?,
    now: Instant,
    topDivider: Boolean,
    onOpen: () -> Unit,
    approvals: Int,
    activation: ScheduledActivation? = null,
    onActivate: () -> Unit = {},
) {
    val scheme = MaterialTheme.colorScheme
    val waiting = thread.awaitingActivation
    Column(Modifier.fillMaxWidth()) {
        if (topDivider) HorizontalDivider(color = hairlineColor())
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier
                    .weight(1f)
                    .clickable(role = Role.Button, onClickLabel = "Abrir a thread", onClick = onOpen)
                    .padding(vertical = 11.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        threadTitle(thread),
                        color = scheme.onBackground,
                        fontSize = 16.sp,
                        lineHeight = 22.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (waiting) {
                        Text(
                            AWAITING_ACTIVATION_NAME,
                            color = braidTokens().warning,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    if (approvals > 0) {
                        Text(
                            awaitingApprovalText(approvals),
                            color = braidTokens().warning,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        project?.let { ProjectLine(it, Modifier.weight(1f, fill = false), markFirst = true) }
                        thread.local?.let {
                            Text(
                                localName(it),
                                color = scheme.onSurfaceVariant,
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                                maxLines = 1,
                            )
                        }
                        Text(
                            whenLabel(thread.updatedAt, now),
                            color = scheme.onSurfaceVariant,
                            fontFamily = BraidMonoFont,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                            maxLines = 1,
                        )
                    }
                }
                if (!waiting) RowStatus(thread)
            }
            if (waiting) {
                ActivateButton(
                    activating = activation?.activating == true,
                    onClick = onActivate,
                    description = "Ativar ${threadTitle(thread)}",
                    minHeight = 40.dp,
                )
            }
        }
        activation?.failure?.let { ActivationFailure(it) }
    }
}

/**
 * O status da última execução na ponta direita da linha: o nome e, colado na borda, o ícone. "Aguardando resposta" vai todo na
 * cor de atenção; os outros levam o nome cinza e o ícone na cor do tom ("Concluída": sucesso). A agendada de uma vez que ainda
 * não disparou diz "Agendada", com o relógio apagado.
 */
@Composable
private fun RowStatus(thread: Thread) {
    val status = thread.status
    val tokens = braidTokens()
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    if (status == null && !isAwaitingFirstFire(thread)) return
    Row(
        Modifier.defaultMinSize(minHeight = 22.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (status != null) {
            Text(
                status.label,
                color = if (status.awaitsReply) tokens.warning else muted,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                maxLines = 1,
            )
            AgentStatusIcon(status = status.taskStatus(), size = 18.dp, decorative = true)
        } else {
            Text("Agendada", color = muted, fontSize = 12.sp, lineHeight = 16.sp, maxLines = 1)
            SvgIcon(
                ScheduledMark,
                size = 18.dp,
                color = tokens.faint,
                strokeWidth = 1.5f,
                grid = 20f,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    }
}

/** O quadrado de canto redondo do ícone de status com o relógio dentro, na grade de 20: o "Agendada" apagado. */
private val ScheduledMark = listOf(SvgPart(svgRect(1.5f, 1.5f, 17f, 17f, 5f)), SvgPart("M10 6v4l2.6 1.6"))
