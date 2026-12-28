package app.braid.mobile.ui.threads

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentrun.RunConversation
import app.braid.mobile.domain.agentrun.RunRole
import app.braid.mobile.domain.agentrun.runDuration
import app.braid.mobile.domain.agentrun.turns
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.chat.ModelSettingsTarget
import app.braid.mobile.domain.chat.modelSettingsTarget
import app.braid.mobile.domain.request.agentRunErrorText
import app.braid.mobile.domain.request.agentRunModelError
import app.braid.mobile.domain.thread.threadTitle
import app.braid.mobile.ui.agentruns.taskStatus
import app.braid.mobile.ui.chat.ModelSettingsLink
import app.braid.mobile.ui.computer.ComputerNotice
import app.braid.mobile.ui.computer.ScreenShortcut
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.tasks.AgentStatusIcon
import java.time.Instant

/**
 * A conversa de leitura de uma thread que não é chat (spec 364, D2): o título, a linha de status (o tipo e que é só leitura) e,
 * da execução mais antiga para a mais nova, um bloco por execução com a conversa dela. Sem campo de resposta. A execução
 * pedida pela âncora (o `runId` da rota) é rolada para o topo e destacada. A thread de chat não abre aqui: [onOpenConversation]
 * leva ao chat.
 */
@Composable
fun ThreadConversationPage(
    onBack: () -> Unit,
    onOpenConversation: (conversationId: String, runId: String?, focus: Boolean) -> Unit,
    onOpenComputer: () -> Unit,
    /** O atalho do erro do modelo ou do uso grátis de uma execução que falhou: a página "Provedores". */
    onOpenModels: (ModelSettingsTarget) -> Unit = {},
    viewModel: ThreadConversationViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    (state as? ThreadConversationUiState.OpensChat)?.let { opens ->
        LaunchedEffect(opens.threadId) { onOpenConversation(opens.threadId, opens.runId, opens.focus) }
    }
    ThreadConversationScreen(
        state = state,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onShowEarlier = viewModel::showEarlier,
        onOpenComputer = onOpenComputer,
        onOpenModels = onOpenModels,
    )
}

@Composable
internal fun ThreadConversationScreen(
    state: ThreadConversationUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onShowEarlier: () -> Unit,
    onOpenComputer: () -> Unit = {},
    onOpenModels: (ModelSettingsTarget) -> Unit = {},
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(title = "CONVERSA", onBack = onBack)
        val content = state as? ThreadConversationUiState.Content
        BraidPullToRefresh(
            refreshing = content?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = content != null,
        ) {
            if (content == null) {
                Column(Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
                    when (state) {
                        ThreadConversationUiState.Loading -> Message(THREAD_CONVERSATION_LOADING_TEXT)
                        ThreadConversationUiState.Missing -> Message(THREAD_NOT_FOUND_TEXT, alert = true)
                        ThreadConversationUiState.Failed -> {
                            Message(THREAD_CONVERSATION_FAILED_TEXT, alert = true)
                            BraidPill(text = "Tentar de novo", onClick = onRetry)
                        }
                        is ThreadConversationUiState.OpensChat -> Message(THREAD_CONVERSATION_OPENING_CHAT_TEXT)
                        is ThreadConversationUiState.Content -> Unit
                    }
                }
            } else {
                Conversation(content, onShowEarlier, onOpenComputer, onOpenModels)
            }
        }
    }
}

@Composable
private fun Conversation(
    content: ThreadConversationUiState.Content,
    onShowEarlier: () -> Unit,
    onOpenComputer: () -> Unit,
    onOpenModels: (ModelSettingsTarget) -> Unit,
) {
    val listState = rememberLazyListState()
    val notices = if (content.notice != null) 1 else 0
    val earlier = if (content.hasEarlier) 1 else 0
    val targetItem = content.targetIndex?.let { 1 + notices + earlier + it }
    val targetReady = content.blocks.getOrNull(content.targetIndex ?: -1)?.conversation is RunConversationState.Loaded
    // Rola até a execução pedida e de novo quando a conversa dela chega (o bloco cresce).
    LaunchedEffect(targetItem, targetReady) {
        targetItem?.let { listState.animateScrollToItem(it) }
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        state = listState,
        contentPadding =
            androidx.compose.foundation.layout
                .PaddingValues(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        item(key = "header") { Header(content) }
        content.notice?.let { notice -> item(key = "notice") { NoticeLine(notice) } }
        if (content.detail.runs.isEmpty()) {
            item(key = "empty") { Message("Esta rotina ainda não disparou.") }
        }
        if (content.hasEarlier) {
            item(key = "earlier") { BraidPill(text = "Mostrar anteriores", onClick = onShowEarlier) }
        }
        items(content.blocks, key = { it.run.id }) { block -> Block(block, content.now, onOpenComputer, onOpenModels) }
    }
}

/** A linha de status ("Rotina · só leitura") e o título da thread em serifa. */
@Composable
private fun Header(content: ThreadConversationUiState.Content) {
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            "${content.kindLabel} · só leitura",
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        Text(
            text = threadTitle(content.detail.thread),
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 32.sp,
            lineHeight = 36.sp,
            letterSpacing = (-0.015).em,
        )
    }
}

/** "Execução #n", a hora, o status e a conversa daquela execução; o bloco da âncora ganha o destaque da marca. */
@Composable
private fun Block(
    block: ConversationBlock,
    now: Instant,
    onOpenComputer: () -> Unit,
    onOpenModels: (ModelSettingsTarget) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val run = block.run
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(if (block.target) scheme.primary.copy(alpha = 0.07f) else scheme.background)
            .border(1.dp, if (block.target) scheme.primary.copy(alpha = 0.55f) else hairlineColor(), shape)
            .padding(14.dp)
            .semantics(mergeDescendants = false) { contentDescription = "Execução #${block.number}" },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "Execução #${block.number}",
                    modifier = Modifier.semantics { heading() },
                    color = scheme.onBackground,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
                Text(
                    listOfNotNull(whenLabel(run.createdAt, now), runDuration(run)?.takeUnless { run.status.active }).joinToString(" · "),
                    color = scheme.onSurfaceVariant,
                    fontFamily = BraidMonoFont,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
            AgentStatusIcon(status = run.status.taskStatus(), size = 14.dp, decorative = true)
            Text(run.status.label, color = scheme.onSurfaceVariant, fontSize = 12.5.sp, lineHeight = 18.sp)
        }
        when (val conversation = block.conversation) {
            RunConversationState.Loading -> RunLine(RUN_CONVERSATION_LOADING_TEXT)
            RunConversationState.Failed -> RunLine(RUN_CONVERSATION_FAILED_TEXT, alert = true)
            is RunConversationState.Loaded -> Turns(block, conversation.conversation, onOpenComputer, onOpenModels)
        }
    }
}

@Composable
private fun Turns(
    block: ConversationBlock,
    conversation: RunConversation,
    onOpenComputer: () -> Unit,
    onOpenModels: (ModelSettingsTarget) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val run = block.run
    val turns = conversation.turns(run.prompt)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        turns.forEach { turn ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    turn.role.label.uppercase(),
                    color = scheme.onSurfaceVariant.copy(alpha = 0.7f),
                    fontFamily = BraidMonoFont,
                    fontSize = 11.sp,
                    lineHeight = 14.sp,
                    letterSpacing = 0.08.em,
                )
                Text(
                    turn.text + if (turn.draft) " ▍" else "",
                    color = if (turn.role == RunRole.User) scheme.onSurfaceVariant else scheme.onBackground,
                    fontSize = 14.sp,
                    lineHeight = 22.sp,
                    overflow = TextOverflow.Clip,
                )
            }
        }
        conversation.computerNotice(run.status.active)?.let { ComputerNotice(it, run.id) }
        if (conversation.screenShortcut(run.status.active)) ScreenShortcut(conversation.waitingScreen, onOpenComputer)
        if (run.status == app.braid.mobile.domain.agentrun.AgentRunStatus.Failed && !run.error.isNullOrEmpty()) {
            RunLine(agentRunErrorText(run.error), alert = true)
            // O erro do modelo da pessoa ou do uso grátis (a tarefa agendada recusada): a pessoa resolve em "Provedores" ou "Agentes".
            agentRunModelError(run.error)?.let { failure ->
                ModelSettingsLink({ onOpenModels(modelSettingsTarget(failure.code, failure.text)) })
            }
        } else if (!run.status.active && turns.none { it.role == RunRole.Assistant }) {
            RunLine(RUN_CONVERSATION_EMPTY_TEXT)
        }
    }
}

@Composable
private fun RunLine(
    text: String,
    alert: Boolean = false,
) {
    Text(
        text = text,
        color = if (alert) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    )
}
