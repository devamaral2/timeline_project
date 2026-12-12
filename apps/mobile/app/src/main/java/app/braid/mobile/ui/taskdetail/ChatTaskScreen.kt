package app.braid.mobile.ui.taskdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.ui.tasks.TaskKindMark
import app.braid.mobile.ui.tasks.TaskSituationGlyph
import app.braid.mobile.ui.tasks.TaskSituationSheet
import app.braid.mobile.ui.tasks.TaskStatusGlyph
import app.braid.mobile.ui.tasks.agentStatusLabel
import app.braid.mobile.ui.tasks.situationName

/**
 * O resumo da conversa do assistente: lê só o pedido (`GET /api/requests/{id}`, com o id da conversa). O botão do chat que o
 * abre é "Ver conversa"; "Continuar de onde parou" abre a conversa no chat.
 */
@Composable
fun ChatTaskPage(
    onBack: () -> Unit,
    onOpenChat: (conversationId: String) -> Unit,
    onOpenProject: (String) -> Unit,
    viewModel: ChatTaskViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // A releitura do turno aberto só anda com a tela à vista.
    LifecycleResumeEffect(Unit) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ChatTaskScreen(
        state = state,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onOpenChat = onOpenChat,
        onOpenProject = onOpenProject,
        onSituationPick = viewModel::chooseSituation,
    )
}

@Composable
fun ChatTaskScreen(
    state: ChatTaskUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onOpenChat: (conversationId: String) -> Unit,
    onOpenProject: (String) -> Unit,
    onSituationPick: (TaskSituation) -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        TopBar(onBack = onBack, onEdit = null, onDelete = null, title = "CONVERSA")
        BraidPullToRefresh(
            refreshing = (state as? ChatTaskUiState.Content)?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state is ChatTaskUiState.Content,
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
                    ChatTaskUiState.Loading -> Message("Carregando conversa…")
                    is ChatTaskUiState.Missing -> Message(state.message, alert = true)
                    is ChatTaskUiState.Failed -> {
                        Message(state.message, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is ChatTaskUiState.Content -> ConversationBody(state, onOpenChat, onOpenProject, onSituationPick)
                }
            }
        }
    }
}

@Composable
private fun ConversationBody(
    content: ChatTaskUiState.Content,
    onOpenChat: (conversationId: String) -> Unit,
    onOpenProject: (String) -> Unit,
    onSituationPick: (TaskSituation) -> Unit,
) {
    val request = content.request
    // O aviso do puxar que falhou fica no topo, onde a pessoa puxou, na mesma linha de alerta do rodapé.
    content.pullNotice?.let { Message(it, alert = true) }
    ChatHeader(request, content.situationError, onSituationPick)
    ChatConversationSection(request, content.now, local = content.local) { onOpenChat(request.id) }
    ChatInfoSection(request, onOpenProject)
    TaskRecordSection(request.createdAt, request.updatedAt, content.now, changing = isOpenAgentStatus(request.status))
}

/**
 * O topo do resumo: o código do tipo, o título e o status do agente, solto na ponta direita da linha. O pedido que terminou
 * ganha o controle de situação na ponta esquerda, o mesmo botão do status de pessoa: o toque abre a folha das três.
 */
@Composable
private fun ChatHeader(
    request: AgentRequest,
    situationError: String?,
    onSituationPick: (TaskSituation) -> Unit,
) {
    var situationOpen by remember { mutableStateOf(false) }
    val situation = request.situation
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TaskKindMark(TaskKind.Chat, brand = true)
        Text(
            text = request.title,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 24.sp,
            lineHeight = 30.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = (-0.02).em,
        )
        Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 40.dp), verticalAlignment = Alignment.CenterVertically) {
            if (situation != null) {
                ChoiceChip(
                    description = "${situationName(situation)}. Mudar situação",
                    enabled = true,
                    onClick = { situationOpen = true },
                ) {
                    TaskSituationGlyph(situation, size = 18.dp)
                    Text(situationName(situation), color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
                }
                Spacer(Modifier.width(12.dp))
            }
            Spacer(Modifier.weight(1f))
            Text(
                agentStatusLabel(request.status) ?: "Agente",
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
            Spacer(Modifier.width(8.dp))
            TaskStatusGlyph(actor = TaskActor.Agent, status = request.status, size = 16.dp)
        }
        if (situationOpen && situation != null) {
            TaskSituationSheet(
                taskName = request.title,
                current = situation,
                onPick = {
                    situationOpen = false
                    // Escolher a que já está não grava nada.
                    if (it != situation) onSituationPick(it)
                },
                onDismiss = { situationOpen = false },
            )
        }
        situationError?.let { NoticeLine(it) }
    }
}
