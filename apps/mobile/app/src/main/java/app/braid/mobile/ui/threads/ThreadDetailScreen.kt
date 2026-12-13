package app.braid.mobile.ui.threads

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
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
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.agentrun.runDuration
import app.braid.mobile.domain.agentrun.runTitle
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.awaitingQuestion
import app.braid.mobile.domain.thread.blockNumber
import app.braid.mobile.domain.thread.conversationTarget
import app.braid.mobile.domain.thread.opensReading
import app.braid.mobile.domain.thread.runCountLabel
import app.braid.mobile.domain.thread.runExcerpt
import app.braid.mobile.domain.thread.situationChoiceOf
import app.braid.mobile.domain.thread.situationChoices
import app.braid.mobile.domain.thread.threadKindLabel
import app.braid.mobile.domain.thread.threadTitle
import app.braid.mobile.ui.agentruns.taskStatus
import app.braid.mobile.ui.project.ProjectDetailLink
import app.braid.mobile.ui.taskdetail.ChoiceChip
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.FactRow
import app.braid.mobile.ui.taskdetail.FactText
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.tasks.AgentStatusIcon
import java.time.Instant

/**
 * Uma thread aberta (ADR 0045; spec 364, #369): o título, a situação no seletor do status da tarefa (vale para a thread inteira),
 * o caminho para a conversa ("Responder na conversa" no chat, "Abrir conversa" nas outras), o aviso quando o agente parou numa
 * pergunta, as Informações e as execuções em linhas enxutas, da mais nova para a mais antiga, cada uma com o link para o momento
 * dela na conversa. O menu da barra copia o id da thread.
 */
@Composable
fun ThreadPage(
    onBack: () -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
    onOpenScheduled: (String) -> Unit,
    viewModel: ThreadDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ThreadScreen(
        state = state,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onChoose = viewModel::choose,
        onCopyId = { id ->
            (context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)
                ?.setPrimaryClip(ClipData.newPlainText("ID da thread", id))
            viewModel.idCopied()
        },
        onOpenRun = onOpenRun,
        onOpenProject = onOpenProject,
        onOpenConversation = onOpenConversation,
        onOpenScheduled = onOpenScheduled,
    )
}

@Composable
internal fun ThreadScreen(
    state: ThreadDetailUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onChoose: (ThreadSituation?) -> Unit,
    onCopyId: (String) -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
    onOpenScheduled: (String) -> Unit,
) {
    val content = state as? ThreadDetailUiState.Content
    val menu: (@Composable (close: () -> Unit) -> Unit)? =
        if (content == null) {
            null
        } else {
            { close ->
                DropdownMenuItem(
                    text = { Text("Copiar ID da thread", fontSize = 14.sp) },
                    onClick = {
                        close()
                        onCopyId(content.detail.thread.id)
                    },
                )
            }
        }
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(title = "THREAD", onBack = onBack, menu = menu)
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
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                when (state) {
                    ThreadDetailUiState.Loading -> Message(THREAD_LOADING_TEXT)
                    ThreadDetailUiState.Missing -> Message(THREAD_NOT_FOUND_TEXT, alert = true)
                    ThreadDetailUiState.Failed -> {
                        Message(THREAD_LOAD_FAILED_TEXT, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is ThreadDetailUiState.Content -> {
                        Header(state.detail, state.saving, onChoose)
                        OpenConversation(state.detail, onOpenConversation)
                        AwaitingNotice(state.detail, onOpenConversation)
                        state.notice?.let { NoticeLine(it) }
                        state.info?.let { InfoLine(it) }
                        Facts(state, onOpenProject, onOpenConversation, onOpenScheduled)
                        Runs(state.detail, state.now, onOpenRun, onOpenConversation)
                    }
                }
            }
        }
    }
}

/** O título da thread e, sob ele, a situação no seletor do status da tarefa. */
@Composable
private fun Header(
    detail: ThreadDetail,
    saving: Boolean,
    onChoose: (ThreadSituation?) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val thread = detail.thread
    var open by rememberSaveable { mutableStateOf(false) }
    val current = situationChoiceOf(thread.situation)
    val name = situationChoices(thread.kind).first { it.choice == current }.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = threadTitle(thread),
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 32.sp,
            lineHeight = 36.sp,
            letterSpacing = (-0.015).em,
        )
        Row {
            ChoiceChip(
                description = "Situação: $name. Trocar situação da thread",
                enabled = !saving,
                onClick = { open = true },
            ) {
                SituationGlyph(current)
                Text(name, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
            }
        }
    }
    if (open) {
        ThreadSituationSheet(
            kind = thread.kind,
            current = current,
            onPick = {
                open = false
                onChoose(it.situation)
            },
            onDismiss = { open = false },
        )
    }
}

/** "Responder na conversa" (chat, no turno da última execução, com o foco no campo) ou "Abrir conversa" (a leitura). */
@Composable
private fun OpenConversation(
    detail: ThreadDetail,
    onOpen: (ConversationTarget) -> Unit,
) {
    val thread = detail.thread
    val last = detail.runs.lastOrNull() ?: return
    if (opensReading(thread.kind)) {
        UnderlinedAction("Abrir conversa", onClick = { onOpen(conversationTarget(thread.kind, thread.id, null, reply = false)) })
    } else {
        UnderlinedAction("Responder na conversa", onClick = { onOpen(conversationTarget(thread.kind, thread.id, last.id, reply = true)) })
    }
}

/** O aviso âmbar: o agente parou numa pergunta. Só aparece com a thread aguardando resposta. */
@Composable
private fun AwaitingNotice(
    detail: ThreadDetail,
    onOpen: (ConversationTarget) -> Unit,
) {
    val question = awaitingQuestion(detail) ?: return
    val last = detail.runs.lastOrNull() ?: return
    val thread = detail.thread
    val amber = braidTokens().warning
    Column(
        Modifier
            .fillMaxWidth()
            .border(BorderStroke(1.dp, amber.copy(alpha = 0.5f)), RoundedCornerShape(14.dp))
            .background(amber.copy(alpha = 0.09f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AgentStatusIcon(status = AgentRunStatus.AwaitingUser.taskStatus(), size = 14.dp, decorative = true)
            Text(
                AgentRunStatus.AwaitingUser.longLabel,
                color = amber,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
        if (question.isNotEmpty()) {
            Text(question, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
        }
        UnderlinedAction("Responder", onClick = { onOpen(conversationTarget(thread.kind, thread.id, last.id, reply = true)) })
    }
}

/** O aviso que não é erro (o id copiado). */
@Composable
private fun InfoLine(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
}

/** Informações: Status, Tipo, Projeto, Conversa e Atividade; a rotina mostra também a tarefa agendada. */
@Composable
private fun Facts(
    state: ThreadDetailUiState.Content,
    onOpenProject: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
    onOpenScheduled: (String) -> Unit,
) {
    val thread = state.detail.thread
    val last = state.detail.runs.lastOrNull()
    val activity =
        listOfNotNull(whenLabel(thread.updatedAt, state.now), last?.let(::runDuration)).joinToString(" · ")
    Section("Informações") {
        Column {
            HorizontalDivider(color = hairlineColor())
            // O status é o do agente (a última execução): a situação, a decisão da pessoa, é o seletor sob o título (ADR 0046).
            thread.status?.let { status ->
                FactRow("Status") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AgentStatusIcon(status = status.taskStatus(), size = 16.dp, decorative = true)
                        FactText(status.longLabel)
                    }
                }
            }
            FactRow("Tipo") { FactText(threadKindLabel(thread.kind, state.detail.runs.map { it.kind })) }
            FactRow("Projeto") { state.project?.let { ProjectDetailLink(it, onOpenProject) } ?: FactText("Projeto padrão") }
            if (last != null) {
                FactRow("Conversa") {
                    UnderlinedAction(
                        "Abrir conversa completa (${runCountLabel(thread.runCount)})",
                        onClick = { onOpenConversation(conversationTarget(thread.kind, thread.id, null, reply = false)) },
                    )
                }
            }
            FactRow("Atividade") { FactText(activity) }
            if (thread.kind == "routine") {
                FactRow("Tarefa agendada") { UnderlinedAction("Abrir a tarefa agendada", onClick = { onOpenScheduled(thread.id) }) }
            }
        }
    }
}

@Composable
private fun Runs(
    detail: ThreadDetail,
    now: Instant,
    onOpenRun: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
) {
    val thread = detail.thread
    Section("Execuções", count = thread.runCount.toString()) {
        if (detail.runs.isEmpty()) {
            Message("Esta rotina ainda não disparou.")
        } else {
            Column {
                HorizontalDivider(color = hairlineColor())
                detail.runs.asReversed().forEachIndexed { offset, run ->
                    val number = blockNumber(thread.runCount, detail.runs.size, detail.runs.size - 1 - offset)
                    RunLine(
                        run = run,
                        number = number,
                        now = now,
                        onOpenRun = { onOpenRun(run.id) },
                        onOpenConversation = {
                            val reply = run.status == AgentRunStatus.AwaitingUser
                            onOpenConversation(conversationTarget(thread.kind, thread.id, run.id, reply = reply))
                        },
                    )
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

/**
 * Uma execução na linha do tempo, sem cartão: o ícone do status, o `#n`, o título (leva ao detalhe da execução), uma linha de
 * trecho (a pergunta, o erro ou a resposta), a hora e a duração, e "Na conversa ↗" ("Responder ↗" na que aguarda a resposta), que leva ao momento dela na conversa.
 */
@Composable
private fun RunLine(
    run: AgentRun,
    number: Int,
    now: Instant,
    onOpenRun: () -> Unit,
    onOpenConversation: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val excerpt = runExcerpt(run)
    val awaiting = run.status == AgentRunStatus.AwaitingUser
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        AgentStatusIcon(
            status = run.status.taskStatus(),
            size = 16.dp,
            label = run.status.label,
            modifier = Modifier.padding(top = 3.dp),
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(
                Modifier
                    .defaultMinSize(minHeight = 32.dp)
                    .clickable(role = Role.Button, onClick = onOpenRun),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("#$number", color = scheme.onSurfaceVariant, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 16.sp)
                Text(
                    runTitle(run),
                    modifier = Modifier.weight(1f, fill = false),
                    color = scheme.onBackground,
                    fontSize = 15.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (excerpt.isNotEmpty()) {
                Text(
                    excerpt,
                    color = scheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    listOfNotNull(whenLabel(run.createdAt, now), runDuration(run)?.takeUnless { run.status.active }).joinToString(" · "),
                    color = scheme.onSurfaceVariant,
                    fontFamily = BraidMonoFont,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                )
                Text(
                    if (awaiting) "Responder ↗" else "Na conversa ↗",
                    modifier =
                        Modifier
                            .defaultMinSize(minHeight = 44.dp)
                            .clickable(role = Role.Button, onClick = onOpenConversation)
                            .padding(vertical = 12.dp),
                    color = scheme.onBackground,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}
