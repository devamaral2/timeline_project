package app.braid.mobile.ui.threads

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.core.designsystem.svgRect
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.SwipeDirection
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadGroup
import app.braid.mobile.domain.thread.groupOf
import app.braid.mobile.domain.thread.groupThreads
import app.braid.mobile.domain.thread.isAwaitingFirstFire
import app.braid.mobile.domain.thread.rowConversation
import app.braid.mobile.domain.thread.swipeTarget
import app.braid.mobile.domain.thread.threadTitle
import app.braid.mobile.ui.agentruns.RunKindMark
import app.braid.mobile.ui.agentruns.taskStatus
import app.braid.mobile.ui.shell.ExecutionDrawerLayout
import app.braid.mobile.ui.shell.PublishThreadsMenu
import app.braid.mobile.ui.shell.SectionMenuModel
import app.braid.mobile.ui.shell.SectionSearch
import app.braid.mobile.ui.shell.sectionFacets
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.agentStatusIcon
import app.braid.mobile.ui.tasks.agentToneColor
import java.time.Instant

/**
 * As threads (ADR 0045, spec 346 e 364, e a das threads minimalistas): a lista de Execuções do web em quatro grupos, na ordem
 * Aguardando revisão, Reservadas, Rotinas e Finalizadas (esta recolhida), cada um só com o título, a contagem e o fio. No topo, a
 * faixa "Em andamento" (as threads ativas de qualquer tipo). A barra tem o voltar, o título e o menu com "Nova tarefa agendada" e
 * "Nova conversa". Cada linha tem duas linhas de texto, sem ícone na frente: o título e, na ponta direita, o status da última
 * execução (nome e ícone); embaixo o projeto e a data. Tocar abre o detalhe. Arrastar para a direita finaliza e para a esquerda
 * reserva (veja [SwipeableRow]); a rotina e a agendada de uma vez não deslizam. A busca por título e as fichas de projeto moram
 * na gaveta de filtros da barra inferior (#371): a lista mantém a barra com a Agenda marcada e tocar nela abre a mesma gaveta de
 * Tarefas, Agenda e Artefatos. O filtro estreita os grupos, não a faixa Em andamento.
 */
@Composable
fun ThreadsPage(
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onNewScheduled: () -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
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
        onOpenConversation = onOpenConversation,
        onNewConversation = onNewConversation,
        onSwipe = viewModel::swipe,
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
    onOpenConversation: (ConversationTarget) -> Unit,
    onNewConversation: () -> Unit,
    onSwipe: (String, SwipeDirection) -> Unit,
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
                            // A faixa lê todas as threads: o que anda aparece mesmo com filtro e mesmo quando nada combina.
                            InProgress(state.inProgress, onOpen, onOpenConversation)
                            if (state.shown.isEmpty()) {
                                Message("Nenhuma thread encontrada. Nada combina com a busca ou o projeto escolhido.")
                                BraidPill(text = "Limpar filtros", onClick = onClearFilters)
                            } else {
                                Groups(state, onOpen, onSwipe)
                            }
                            if (state.nextCursor != null) {
                                BraidPill(
                                    text = if (state.loadingMore) "Carregando…" else "Carregar mais",
                                    onClick = onLoadMore,
                                    enabled = !state.loadingMore,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * A faixa "Em andamento" (a do chat, `OtherConversations`): o título em mono com a contagem e uma linha por thread ativa, com o
 * ícone do tipo, o título e o status. A linha abre o detalhe; a seta abre a conversa no momento atual. Sem thread ativa, não é
 * desenhada.
 */
@Composable
private fun InProgress(
    threads: List<Thread>,
    onOpen: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
) {
    if (threads.isEmpty()) return
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(scheme.surface)
            .border(1.dp, hairlineColor(), shape)
            .semantics { contentDescription = "Em andamento" },
    ) {
        Row(
            Modifier.fillMaxWidth().height(30.dp).padding(horizontal = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "EM ANDAMENTO",
                modifier = Modifier.semantics { heading() },
                color = braidTokens().faint,
                fontFamily = BraidMonoFont,
                fontSize = 10.5.sp,
                lineHeight = 16.sp,
                letterSpacing = 0.08.em,
            )
            Text(
                text = threads.size.toString(),
                modifier =
                    Modifier
                        .background(scheme.background, CircleShape)
                        .border(1.dp, hairlineColor(), CircleShape)
                        .padding(horizontal = 6.dp),
                color = scheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 10.sp,
                lineHeight = 16.sp,
            )
        }
        threads.forEach { thread ->
            HorizontalDivider(color = hairlineColor())
            InProgressRow(thread, onOpen, onOpenConversation)
        }
    }
}

@Composable
private fun InProgressRow(
    thread: Thread,
    onOpen: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val status = thread.status
    val conversation = rowConversation(thread, forReply = false)
    Row(Modifier.fillMaxWidth().heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 40.dp)
                .clickable(role = Role.Button, onClickLabel = "Abrir a thread") { onOpen(thread.id) }
                .padding(start = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val lastRunKind = thread.lastRunKind
            if (lastRunKind != null) {
                RunKindMark(lastRunKind, size = 15.dp, color = scheme.onSurfaceVariant)
            } else {
                Spacer(Modifier.size(15.dp))
            }
            Text(
                text = threadTitle(thread),
                modifier = Modifier.weight(1f),
                color = scheme.onSurface,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (status != null) {
                val tone = agentToneColor(agentStatusIcon(status.taskStatus()).tone)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = status.label,
                        modifier = Modifier.clearAndSetSemantics {},
                        color = tone,
                        fontFamily = BraidMonoFont,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                        maxLines = 1,
                    )
                    AgentStatusIcon(status = status.taskStatus(), size = 16.dp, decorative = true)
                }
            }
        }
        if (conversation != null) {
            Box(
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button) { onOpenConversation(conversation) }
                    .semantics { contentDescription = "Abrir a conversa de “${threadTitle(thread)}”" },
                contentAlignment = Alignment.Center,
            ) {
                SvgIcon(BraidIcons.arrowUpRight, size = 16.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
            }
        }
    }
}

@Composable
private fun Groups(
    state: ThreadsUiState.Content,
    onOpen: (String) -> Unit,
    onSwipe: (String, SwipeDirection) -> Unit,
) {
    val groups = groupThreads(state.shown)
    // O grupo em que cada thread estava na composição anterior: a que mudou de grupo (pelo gesto, ou voltando de uma recusa do
    // servidor) chega abrindo a altura, em vez de aparecer de uma vez.
    val lastGroups = remember { mutableMapOf<String, ThreadGroup>() }
    val arrived =
        state.shown
            .filter { thread -> lastGroups[thread.id]?.let { it != groupOf(thread) } == true }
            .map(Thread::id)
            .toSet()
    SideEffect { state.threads.forEach { lastGroups[it.id] = groupOf(it) } }
    ThreadGroup.entries.forEach { group ->
        // Cada grupo tem a composição dele: quando um esvazia (a última thread foi para outro grupo) os de baixo não herdam a
        // posição, nem as linhas recolhidas, dele.
        val threads = groups[group].orEmpty()
        // Sem `return` dentro do `key`: o retorno nao local de um lambda inline do Compose gera um metodo que o dex recusa.
        if (threads.isEmpty()) return@forEach
        key(group) {
            // Finalizadas já não esperam nada da pessoa: abre recolhida, com a contagem à vista.
            var closed by rememberSaveable(group) { mutableStateOf(group == ThreadGroup.Finished) }
            GroupHeader(group, threads.size, !closed) { closed = !closed }
            if (!closed) {
                Column {
                    threads.forEach { thread ->
                        key(thread.id) {
                            ThreadListRow(
                                thread = thread,
                                project = state.projects[thread.projectId],
                                now = state.now,
                                arriving = thread.id in arrived,
                                onOpen = { onOpen(thread.id) },
                                onSwipe = { direction -> onSwipe(thread.id, direction) },
                            )
                        }
                    }
                }
            }
        }
    }
}

/** O título do grupo (a caixa alta do rótulo), a contagem e o fio até a margem, sem fundo; o chevron recolhe e abre. */
@Composable
private fun GroupHeader(
    group: ThreadGroup,
    count: Int,
    open: Boolean,
    onToggle: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .height(44.dp)
            .clickable(role = Role.Button, onClick = onToggle)
            .semantics(mergeDescendants = true) {
                heading()
                stateDescription = if (open) "Aberto" else "Recolhido"
            },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(
            if (open) BraidIcons.chevronDown else BraidIcons.chevronRight,
            size = 16.dp,
            color = scheme.onSurfaceVariant,
            strokeWidth = 1.75f,
        )
        Text(
            group.title.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            fontWeight = FontWeight.Medium,
            letterSpacing = 0.08.em,
        )
        Text(count.toString(), color = braidTokens().faint, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 16.sp)
        HorizontalDivider(Modifier.weight(1f), color = hairlineColor())
    }
}

/**
 * Uma thread da lista, a thread comum desliza e a rotina (e a agendada de uma vez) fica parada. As duas ações saem de
 * [swipeTarget], a mesma regra do ViewModel.
 */
@Composable
private fun ThreadListRow(
    thread: Thread,
    project: Project?,
    now: Instant,
    arriving: Boolean,
    onOpen: () -> Unit,
    onSwipe: (SwipeDirection) -> Unit,
) {
    val rightTarget = swipeTarget(thread, SwipeDirection.Right)
    val leftTarget = swipeTarget(thread, SwipeDirection.Left)
    if (rightTarget == null && leftTarget == null) {
        ThreadRow(thread, project, now, onOpen)
    } else {
        SwipeableRow(
            right = rightTarget?.let { swipeVisual(it) },
            left = leftTarget?.let { swipeVisual(it) },
            arriving = arriving,
            onCommit = onSwipe,
        ) {
            ThreadRow(thread, project, now, onOpen)
        }
    }
}

/**
 * Uma thread, em duas linhas e sem ícone na frente (o grupo já diz a situação): o título com reticências e, na ponta direita, o
 * status (nome e ícone); embaixo o projeto e a data. A linha toda abre o detalhe.
 */
@Composable
private fun ThreadRow(
    thread: Thread,
    project: Project?,
    now: Instant,
    onOpen: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth()) {
        HorizontalDivider(color = hairlineColor())
        Row(
            Modifier
                .fillMaxWidth()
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
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    project?.let { ProjectLine(it, Modifier.weight(1f, fill = false), markFirst = true) }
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
            RowStatus(thread)
        }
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
