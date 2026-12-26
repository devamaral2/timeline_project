package app.braid.mobile.ui.threads

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.runDuration
import app.braid.mobile.domain.agentrun.runKindLabel
import app.braid.mobile.domain.agentrun.runTitle
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.externalwrite.awaitingApprovalText
import app.braid.mobile.domain.task.AWAITING_ACTIVATION_NAME
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadScheduleMode
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.asksReply
import app.braid.mobile.domain.thread.awaitingQuestion
import app.braid.mobile.domain.thread.blockNumber
import app.braid.mobile.domain.thread.conversationLabel
import app.braid.mobile.domain.thread.conversationTarget
import app.braid.mobile.domain.thread.isScheduled
import app.braid.mobile.domain.thread.opensReading
import app.braid.mobile.domain.thread.threadTitle
import app.braid.mobile.ui.agentruns.RunKindMark
import app.braid.mobile.ui.agentruns.taskStatus
import app.braid.mobile.ui.project.ProjectDetailLink
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.FactRow
import app.braid.mobile.ui.taskdetail.FactText
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.taskedit.ACTIVATION_NOTICE_TEXT
import app.braid.mobile.ui.taskedit.ActivateButton
import app.braid.mobile.ui.taskedit.ActivationFailure
import app.braid.mobile.ui.tasks.AgentStatusIcon
import java.time.Instant

/**
 * Uma thread aberta (ADR 0045; spec 364 e a das threads minimalistas): o título e, numa linha sob ele, o seletor da situação sem
 * borda (vale para a thread inteira) com a seta ↗ da conversa na ponta direita; o aviso quando o agente parou numa pergunta, as
 * Informações (sem "Tipo") e as execuções em duas linhas, da mais nova para a mais antiga, cada uma com a seta ↗ para o momento
 * dela na conversa. A rotina (e a agendada de uma vez) leva no lugar do seletor a marca fixa "Rotina", mais a agenda, o próximo
 * disparo e o agente nas Informações, e o botão "Cancelar rotina", que pede a confirmação numa folha. O menu da barra copia o id da
 * thread e, na rotina, abre a edição.
 */
@Composable
fun ThreadPage(
    onBack: () -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
    onEditScheduled: (String) -> Unit,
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
        onEditScheduled = onEditScheduled,
        onAskCancel = viewModel::askCancel,
        onKeep = viewModel::dismissCancel,
        onConfirmCancel = viewModel::confirmCancel,
        onActivate = viewModel::activate,
    )
}

@Composable
internal fun ThreadScreen(
    state: ThreadDetailUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onChoose: (ThreadSituation) -> Unit,
    onCopyId: (String) -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
    onEditScheduled: (String) -> Unit,
    onAskCancel: () -> Unit,
    onKeep: () -> Unit,
    onConfirmCancel: () -> Unit,
    onActivate: () -> Unit,
) {
    val content = state as? ThreadDetailUiState.Content
    val menu: (@Composable (close: () -> Unit) -> Unit)? =
        if (content == null) {
            null
        } else {
            { close ->
                if (content.cancellable) {
                    DropdownMenuItem(
                        text = { Text("Editar rotina", fontSize = 14.sp) },
                        onClick = {
                            close()
                            onEditScheduled(content.detail.thread.id)
                        },
                    )
                }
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
        DetailTopBar(title = if (content?.cancellable == true) "ROTINA" else "THREAD", onBack = onBack, menu = menu)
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
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                    .navigationBarsPadding(),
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
                        Header(state, onChoose, onOpenConversation)
                        AwaitingNotice(state.detail, onOpenConversation)
                        if (state.awaitingActivation) ActivationNotice(state, onActivate)
                        state.notice?.let { NoticeLine(it) }
                        state.info?.let { InfoLine(it) }
                        Facts(state, onOpenProject)
                        Runs(state.detail, state.approvals, state.now, onOpenRun, onOpenConversation)
                        if (state.cancellable) CancelRoutine(onClick = onAskCancel)
                    }
                }
            }
        }
    }
    if (content != null && content.confirmingCancel) {
        CancelRoutineSheet(working = content.cancelling, onConfirm = onConfirmCancel, onKeep = onKeep)
    }
}

/**
 * O título da thread e, numa linha sob ele, o seletor da situação sem borda, alinhado à margem do título, com a seta ↗ da conversa
 * na ponta direita. A rotina tem no lugar do seletor a marca fixa "Rotina" (não clicável).
 */
@Composable
private fun Header(
    state: ThreadDetailUiState.Content,
    onChoose: (ThreadSituation) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val detail = state.detail
    val thread = detail.thread
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = threadTitle(thread),
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 32.sp,
            lineHeight = 36.sp,
            letterSpacing = (-0.015).em,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (state.cancellable) {
                ScheduleMark(detail)
            } else {
                ThreadSituationMenu(current = thread.situation, enabled = !state.saving, onPick = onChoose)
            }
            Spacer(Modifier.weight(1f))
            val last = detail.runs.lastOrNull()
            if (last != null) {
                ConversationArrow(
                    description = "Abrir a conversa",
                    onClick = {
                        onOpenConversation(
                            if (opensReading(thread.kind)) {
                                conversationTarget(thread.kind, thread.id, null, reply = false)
                            } else {
                                conversationTarget(thread.kind, thread.id, last.id, reply = asksReply(last))
                            },
                        )
                    },
                )
            }
        }
    }
}

/** A marca fixa de quem é agendada: "Rotina" com o repetir na cor da rotina, ou "Agendada" com o relógio na de uma vez. */
@Composable
private fun ScheduleMark(detail: ThreadDetail) {
    val once = (detail.schedule?.mode ?: detail.thread.schedule?.mode) == ThreadScheduleMode.Once
    val color = braidTokens().routine
    Row(
        Modifier.defaultMinSize(minHeight = 48.dp).padding(horizontal = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(if (once) BraidIcons.clock else BraidIcons.repeat, size = 18.dp, color = color, strokeWidth = 1.75f)
        Text(
            if (once) "Agendada" else "Rotina",
            color = color,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.Medium,
        )
    }
}

/**
 * A seta ↗ da conversa, só o ícone, com a área de toque de 48 dp; [tint] a pinta de atenção na que espera a resposta. O toque sai
 * 12 dp da margem direita, para o ícone ficar rente a ela, como no desenho.
 */
@Composable
private fun ConversationArrow(
    description: String,
    onClick: () -> Unit,
    tint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    iconSize: Int = 20,
) {
    Box(
        Modifier
            .offset(x = 12.dp)
            .size(48.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        SvgIcon(BraidIcons.arrowUpRight, size = iconSize.dp, color = tint, strokeWidth = 1.75f, modifier = Modifier.clearAndSetSemantics {})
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
    val status = thread.status ?: return
    val amber = braidTokens().warning
    val asked = question.isNotEmpty()
    Column(
        Modifier
            .fillMaxWidth()
            .border(BorderStroke(1.dp, amber.copy(alpha = 0.5f)), RoundedCornerShape(14.dp))
            .background(amber.copy(alpha = 0.09f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AgentStatusIcon(status = status.taskStatus(), size = 14.dp, decorative = true)
            Text(
                if (asked) status.longLabel else "Aguardando sua aprovação",
                color = amber,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
        if (asked) {
            Text(question, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
        }
        UnderlinedAction(
            if (asked) "Responder" else "Ver o pedido de aprovação",
            onClick = { onOpen(conversationTarget(thread.kind, thread.id, last.id, reply = asked)) },
        )
    }
}

/** O aviso âmbar da tarefa agendada que só roda depois de ativada (ADR 0081), com o "Ativar". */
@Composable
private fun ActivationNotice(
    state: ThreadDetailUiState.Content,
    onActivate: () -> Unit,
) {
    val amber = braidTokens().warning
    Column(
        Modifier
            .fillMaxWidth()
            .border(BorderStroke(1.dp, amber.copy(alpha = 0.5f)), RoundedCornerShape(14.dp))
            .background(amber.copy(alpha = 0.09f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(ACTIVATION_NOTICE_TEXT, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
        ActivateButton(state.activating, onActivate)
        state.activationError?.let { ActivationFailure(it) }
    }
}

/** O aviso que não é erro (o id copiado). */
@Composable
private fun InfoLine(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
}

/**
 * Informações: Status, Projeto e Atividade; a rotina mostra Status, Agenda, Próximo disparo, Agente e Projeto. Sem "Tipo": a
 * thread não tem tipo, só as execuções.
 */
@Composable
private fun Facts(
    state: ThreadDetailUiState.Content,
    onOpenProject: (String) -> Unit,
) {
    val thread = state.detail.thread
    val schedule = state.detail.schedule
    val last = state.detail.runs.lastOrNull()
    val activity =
        listOfNotNull(whenLabel(thread.updatedAt, state.now), last?.let(::runDuration)).joinToString(" · ")
    Section("Informações") {
        Column {
            HorizontalDivider(color = hairlineColor())
            // O status é o do agente (a última execução): a situação, a decisão da pessoa, é o seletor sob o título (ADR 0046).
            val status = thread.status
            if (state.awaitingActivation) {
                FactRow("Status") {
                    Text(
                        AWAITING_ACTIVATION_NAME,
                        color = braidTokens().warning,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            } else if (status != null) {
                FactRow("Status") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AgentStatusIcon(status = status.taskStatus(), size = 16.dp, decorative = true)
                        FactText(status.longLabel)
                    }
                }
            } else if (state.cancellable) {
                FactRow("Status") { FactText("Aguardando o primeiro disparo") }
            }
            if (state.cancellable) {
                schedule?.agenda?.takeIf { it.isNotEmpty() }?.let { FactRow("Agenda") { FactText(it) } }
                if (!state.awaitingActivation) {
                    FactRow("Próximo disparo") {
                        val next = schedule?.nextRunAt ?: thread.schedule?.nextRunAt
                        FactText(next?.let { whenLabel(it, state.now) } ?: "Sem próximo disparo")
                    }
                }
                schedule?.agentName?.takeIf { it.isNotEmpty() }?.let { FactRow("Agente") { FactText(it) } }
            }
            FactRow("Projeto") { state.project?.let { ProjectDetailLink(it, onOpenProject) } ?: FactText("Projeto padrão") }
            if (!state.cancellable) FactRow("Atividade") { FactText(activity) }
        }
    }
}

@Composable
private fun Runs(
    detail: ThreadDetail,
    approvals: Map<String, Int>,
    now: Instant,
    onOpenRun: (String) -> Unit,
    onOpenConversation: (ConversationTarget) -> Unit,
) {
    val thread = detail.thread
    Section("Execuções", count = thread.runCount.toString()) {
        if (detail.runs.isEmpty()) {
            Message(if (isScheduled(thread)) "Esta rotina ainda não disparou." else "Nenhuma execução ainda.")
        } else {
            Column {
                HorizontalDivider(color = hairlineColor())
                detail.runs.asReversed().forEachIndexed { offset, run ->
                    val number = blockNumber(thread.runCount, detail.runs.size, detail.runs.size - 1 - offset)
                    RunLine(
                        run = run,
                        number = number,
                        approvals = approvals[run.id] ?: 0,
                        now = now,
                        onOpenRun = { onOpenRun(run.id) },
                        onOpenConversation = {
                            onOpenConversation(conversationTarget(thread.kind, thread.id, run.id, reply = asksReply(run)))
                        },
                    )
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

/**
 * Uma execução na linha do tempo, sem cartão, em duas linhas: o ícone do status, o `#n` e o título (leva ao detalhe da execução);
 * embaixo a hora, a duração e o tipo da execução (ícone e nome). Na ponta direita, centrada nas duas linhas, a seta ↗ que leva
 * ao momento dela na conversa, na cor de atenção quando a execução espera a resposta.
 */
@Composable
private fun RunLine(
    run: AgentRun,
    number: Int,
    approvals: Int,
    now: Instant,
    onOpenRun: () -> Unit,
    onOpenConversation: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val awaiting = run.status.awaitsReply
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).clickable(role = Role.Button, onClickLabel = "Abrir a execução", onClick = onOpenRun)) {
            Row(
                Modifier.padding(top = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AgentStatusIcon(status = run.status.taskStatus(), size = 18.dp, label = run.status.label)
                Row(
                    Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "#$number",
                        color = braidTokens().faint,
                        fontFamily = BraidMonoFont,
                        fontSize = 12.sp,
                        lineHeight = 20.sp,
                    )
                    Text(
                        runTitle(run),
                        modifier = Modifier.weight(1f, fill = false),
                        color = scheme.onBackground,
                        fontSize = 15.sp,
                        lineHeight = 20.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Row(
                Modifier.padding(start = 28.dp, bottom = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    listOfNotNull(whenLabel(run.createdAt, now), runDuration(run)?.takeUnless { run.status.active }).joinToString(" · "),
                    color = scheme.onSurfaceVariant,
                    fontFamily = BraidMonoFont,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    RunKindMark(run.kind, size = 13.dp, color = scheme.onSurfaceVariant)
                    Text(runKindLabel(run.kind), color = scheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 18.sp)
                }
            }
            if (approvals > 0) {
                Text(
                    awaitingApprovalText(approvals),
                    modifier = Modifier.padding(start = 28.dp, bottom = 6.dp),
                    color = braidTokens().warning,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        ConversationArrow(
            description = conversationLabel(run),
            onClick = onOpenConversation,
            tint = if (awaiting) braidTokens().warning else scheme.onSurfaceVariant,
            iconSize = 18,
        )
    }
}

/** "Cancelar rotina": o botão de contorno, vermelho, centrado e afastado das execuções; abre a confirmação. */
@Composable
private fun CancelRoutine(onClick: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Box(Modifier.fillMaxWidth().padding(top = 24.dp), contentAlignment = Alignment.Center) {
        Row(
            Modifier
                .height(44.dp)
                .border(BorderStroke(1.dp, scheme.outline), RoundedCornerShape(8.dp))
                .clip(RoundedCornerShape(8.dp))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(
                BraidIcons.circleX,
                size = 16.dp,
                color = scheme.error,
                strokeWidth = 1.75f,
                modifier = Modifier.clearAndSetSemantics {},
            )
            Text("Cancelar rotina", color = scheme.error, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

/**
 * A confirmação "Cancelar a rotina?", numa folha inferior: o botão cheio, vermelho, que cancela e o de só texto que mantém. Com o
 * cancelamento em curso os dois ficam desligados.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CancelRoutineSheet(
    working: Boolean,
    onConfirm: () -> Unit,
    onKeep: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    ModalBottomSheet(
        onDismissRequest = { if (!working) onKeep() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = scheme.surface,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                "Cancelar a rotina?",
                color = scheme.onSurface,
                fontFamily = BraidDisplayFont,
                fontSize = 24.sp,
                lineHeight = 30.sp,
                letterSpacing = (-0.01).em,
            )
            Text(
                "Ela não dispara mais e vai para Finalizadas. As execuções feitas continuam na thread.",
                color = scheme.onSurfaceVariant,
                fontSize = 15.sp,
                lineHeight = 22.sp,
            )
            Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SheetButton(
                    text = if (working) "Cancelando…" else "Cancelar rotina",
                    enabled = !working,
                    background = scheme.error,
                    color = scheme.onError,
                    onClick = onConfirm,
                )
                SheetButton(
                    text = "Manter rotina",
                    enabled = !working,
                    background = Color.Transparent,
                    color = scheme.onSurface,
                    onClick = onKeep,
                )
            }
        }
    }
}

@Composable
private fun SheetButton(
    text: String,
    enabled: Boolean,
    background: Color,
    color: Color,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(48.dp)
            .alpha(if (enabled) 1f else 0.6f)
            .clip(CircleShape)
            .background(background)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = color, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
    }
}
