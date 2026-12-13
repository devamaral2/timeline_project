package app.braid.mobile.ui.threads

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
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
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.SituationChoice
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadGroup
import app.braid.mobile.domain.thread.groupThreads
import app.braid.mobile.domain.thread.rowConversation
import app.braid.mobile.domain.thread.runCountLabel
import app.braid.mobile.domain.thread.situationChoiceOf
import app.braid.mobile.domain.thread.situationChoices
import app.braid.mobile.domain.thread.threadTitle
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
 * As threads (ADR 0045, spec 346 e 364): a lista de Execuções do web em grupos pela decisão da pessoa, sem o cabeçalho grande:
 * só a barra com o voltar, o título, e o menu com "Tarefas agendadas" e "Nova conversa". No topo, a faixa "Em andamento" (as
 * threads ativas de qualquer tipo). "Aguardando revisão" abre a lista, destacada; depois Rotinas, Reservados, Finalizadas
 * (recolhida) e Recentes. Cada linha tem à esquerda o ícone da situação, que abre a escolha; no meio o título (abre o detalhe),
 * o quando, o status, o projeto e a contagem de execuções; à direita o balão da conversa, que vira "Responder" quando a thread
 * espera a resposta. A busca por título e as fichas de projeto moram na gaveta de filtros da barra inferior (#371): a lista mantém
 * a barra com a Agenda marcada e tocar nela abre a mesma gaveta de Tarefas, Agenda e Artefatos. O filtro estreita os grupos, não
 * a faixa Em andamento.
 */
@Composable
fun ThreadsPage(
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onOpenScheduled: () -> Unit,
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
        onOpenScheduled = onOpenScheduled,
        onOpenConversation = onOpenConversation,
        onNewConversation = onNewConversation,
        onChoose = viewModel::choose,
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
    onOpenScheduled: () -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
    onNewConversation: () -> Unit,
    onChoose: (String, SituationChoice) -> Unit,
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
                    text = { Text("Tarefas agendadas", fontSize = 14.sp) },
                    leadingIcon = { SvgIcon(BraidIcons.calendarDays, size = 18.dp) },
                    onClick = {
                        close()
                        onOpenScheduled()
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
                verticalArrangement = Arrangement.spacedBy(16.dp),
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
                                Groups(state, onOpen, onOpenConversation, onChoose)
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
            SvgIcon(kindIcon(thread), size = 15.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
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

/** O ícone do tipo da thread na faixa: a conversa, a rotina (relógio) ou o agente (o robô). */
private fun kindIcon(thread: Thread) =
    when (thread.kind) {
        "chat" -> BraidIcons.messageSquare
        "routine" -> BraidIcons.clock
        else -> BraidIcons.bot
    }

@Composable
private fun Groups(
    state: ThreadsUiState.Content,
    onOpen: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
    onChoose: (String, SituationChoice) -> Unit,
) {
    // A linha cuja situação está sendo escolhida: uma folha só para a lista inteira.
    var choosing by rememberSaveable { mutableStateOf<String?>(null) }
    val groups = groupThreads(state.shown)
    ThreadGroup.entries.forEach { group ->
        val threads = groups[group].orEmpty()
        if (threads.isEmpty()) return@forEach
        // Finalizadas já não esperam nada da pessoa: abre recolhida, com a contagem à vista.
        var open by rememberSaveable(group) { mutableStateOf(group != ThreadGroup.Finished) }
        GroupHeader(group, threads.size, open, collapsible = group == ThreadGroup.Finished) { open = !open }
        if (open) {
            Column {
                HorizontalDivider(color = hairlineColor())
                threads.forEach { thread ->
                    ThreadRow(
                        thread = thread,
                        projectName = state.projectNames[thread.projectId],
                        now = state.now,
                        highlighted = group == ThreadGroup.AwaitingReview,
                        onOpen = { onOpen(thread.id) },
                        onChooseSituation = { choosing = thread.id },
                        onOpenConversation = onOpenConversation,
                    )
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
    state.threads.firstOrNull { it.id == choosing }?.let { thread ->
        ThreadSituationSheet(
            kind = thread.kind,
            current = situationChoiceOf(thread.situation),
            onPick = { choice ->
                choosing = null
                onChoose(thread.id, choice)
            },
            onDismiss = { choosing = null },
        )
    }
}

@Composable
private fun GroupHeader(
    group: ThreadGroup,
    count: Int,
    open: Boolean,
    collapsible: Boolean,
    onToggle: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .let { if (collapsible) it.clickable(role = Role.Button, onClick = onToggle) else it }
            .semantics(mergeDescendants = true) { heading() }
            .padding(top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            group.title,
            color = if (group == ThreadGroup.AwaitingReview) scheme.primary else scheme.onSurfaceVariant,
            fontSize = 13.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(
            if (collapsible) "$count · ${if (open) "recolher" else "mostrar"}" else "$count",
            color = scheme.onSurfaceVariant,
            fontSize = 13.sp,
            lineHeight = 20.sp,
        )
    }
}

/**
 * Uma thread da lista, em três colunas: o ícone da situação (abre a escolha), o meio (o título, o quando, o status e o projeto, e
 * a nota com a contagem de execuções), que leva ao detalhe, e o balão da conversa. Os dois destinos não se sobrepõem.
 */
@Composable
private fun ThreadRow(
    thread: Thread,
    projectName: String?,
    now: Instant,
    highlighted: Boolean,
    onOpen: () -> Unit,
    onChooseSituation: () -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val status = thread.status
    val choice = situationChoiceOf(thread.situation)
    val current = situationChoices(thread.kind).first { it.choice == choice }.current
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onChooseSituation)
                .semantics { contentDescription = "Situação de “${threadTitle(thread)}”: $current" },
            contentAlignment = Alignment.Center,
        ) {
            SituationGlyph(choice)
        }
        Column(
            Modifier
                .weight(1f)
                .clickable(role = Role.Button, onClickLabel = "Abrir a thread", onClick = onOpen)
                .padding(vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                threadTitle(thread),
                color = if (highlighted) scheme.primary else scheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Medium,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(whenLabel(thread.updatedAt, now), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                // O estado sai por extenso ao lado: o ícone só enfeita. A rotina sem disparo não tem estado.
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (status != null) AgentStatusIcon(status = status.taskStatus(), size = 16.dp, decorative = true)
                    Text(statusText(status), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                }
                projectName?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp) }
            }
            Text(runCountLabel(thread.runCount), color = braidTokens().faint, fontSize = 12.sp, lineHeight = 18.sp)
        }
        rowConversation(thread, forReply = true)?.let { conversation ->
            ConversationBalloon(thread, conversation, onClick = { onOpenConversation(conversation) })
        }
    }
}

/** O balão da conversa da linha; vira "Responder" em âmbar quando a thread de chat parou numa pergunta. */
@Composable
private fun ConversationBalloon(
    thread: Thread,
    conversation: ConversationTarget,
    onClick: () -> Unit,
) {
    val reply = conversation is ConversationTarget.Chat && conversation.focus
    val tokens = braidTokens()
    val tint = if (reply) tokens.warning else MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier
            .heightIn(min = 44.dp)
            .clip(CircleShape)
            .background(if (reply) tokens.warning.copy(alpha = REPLY_BACKGROUND_ALPHA) else Color.Transparent)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = if (reply) "Responder em “${threadTitle(thread)}”" else "Conversa de “${threadTitle(thread)}”"
            }.padding(horizontal = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(BraidIcons.messageSquare, size = 18.dp, color = tint, strokeWidth = 1.75f)
        if (reply) {
            Text(
                "Responder",
                modifier =
                    Modifier.clearAndSetSemantics {
                    },
                color = tint,
                fontSize = 12.5.sp,
                lineHeight = 16.sp,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}

private const val REPLY_BACKGROUND_ALPHA = 0.12f

/** O status da última execução por extenso; a rotina que ainda não disparou espera o primeiro disparo. */
internal fun statusText(status: AgentRunStatus?): String = status?.label ?: "Aguardando o primeiro disparo"
