package app.braid.mobile.ui.chat

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.TypeCapsule
import app.braid.mobile.core.designsystem.braidBrand
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.artifactTypeHue
import app.braid.mobile.domain.artifact.artifactTypeLabel
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ModelSettingsTarget
import app.braid.mobile.domain.chat.ReplyTexts
import app.braid.mobile.domain.chat.chatEntityText
import app.braid.mobile.domain.chat.modelSettingsTarget
import app.braid.mobile.domain.chat.replierOf
import app.braid.mobile.domain.chat.replyFooter
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.EntityKind
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.QueryTable
import app.braid.mobile.domain.request.RequestEntity
import app.braid.mobile.domain.request.RequestOperation
import app.braid.mobile.domain.request.SENSITIVE_DATA_SEND_ANYWAY
import app.braid.mobile.domain.request.TraceStatus
import app.braid.mobile.domain.request.isTurnAnswered
import app.braid.mobile.domain.request.isTurnRunning
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.ui.documents.DocumentIcons
import app.braid.mobile.ui.taskedit.ScheduledActivation

/** Para onde leva cada registro que a resposta tocou; `null` quando a tela de destino ainda não existe, e a linha é só texto. */
class ChatEntityLinks(
    val openTask: ((String) -> Unit)? = null,
    val openDocument: ((String) -> Unit)? = null,
    /** A lista de Execuções, que são threads (o link do topo do chat, no lugar do antigo "Ver conversa"; ADR 0045). */
    val openThreads: (() -> Unit)? = null,
    /** A thread de uma tarefa agendada (o id é o da tarefa), pelo cartão dela. */
    val openThread: ((String) -> Unit)? = null,
    /** A tela do computador, pelo atalho da conversa. */
    val openComputer: (() -> Unit)? = null,
    /** "Provedores" ou "Agentes", pelo atalho dos erros do modelo da pessoa e da falta de provedor. */
    val openModels: ((ModelSettingsTarget) -> Unit)? = null,
) {
    fun opener(entity: RequestEntity): (() -> Unit)? {
        if (entity.operation == RequestOperation.Delete) return null
        val open = if (entity.kind == EntityKind.Task) openTask else openDocument
        return open?.let { { it(entity.id) } }
    }
}

/**
 * Um círculo que gira: o passo em andamento e o "Entendendo o pedido…". O giro é um laço, fora da escala de movimento
 * (`Motion`), e pára quando o sistema pede menos animação, como no web (`prefers-reduced-motion`).
 */
@Composable
internal fun Spinner(
    size: Dp,
    color: Color,
    modifier: Modifier = Modifier,
    strokeWidth: Float = 2.2f,
) {
    val angle by rememberSpinnerAngle(rememberReducedMotion())
    SvgIcon(BraidIcons.spinner, size = size, color = color, strokeWidth = strokeWidth, modifier = modifier.rotate(angle))
}

@Composable
private fun rememberSpinnerAngle(reduced: Boolean): State<Float> {
    if (reduced) return remember { mutableFloatStateOf(0f) }
    return rememberInfiniteTransition(label = "spinner").animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(1000, easing = LinearEasing), RepeatMode.Restart),
        label = "spinnerAngle",
    )
}

/**
 * A mensagem de quem escreve (C1 Linha Pura): só o texto, na faixa de largura inteira com fios de 1 dp em cima e embaixo.
 * [flashed] é o turno que a thread pediu: a faixa vem tingida de marca e volta ao normal, uma vez (a mesma do web).
 */
@Composable
internal fun UserBubble(
    message: ChatMessage.User,
    flashed: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    val background by animateColorAsState(
        targetValue = if (flashed) braidBrand().copy(alpha = FLASH_ALPHA).compositeOver(scheme.secondary) else scheme.secondary,
        // Tinge na hora; ao fim do destaque volta ao normal devagar.
        animationSpec = tween(Motion.ms(if (flashed) 0 else 6_400)),
        label = "turnFlash",
    )
    Column(
        Modifier
            .bleed(CHAT_MARGIN)
            .background(background),
    ) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
        Text(
            text = message.text,
            modifier = Modifier.padding(horizontal = CHAT_MARGIN, vertical = 12.dp),
            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.5.sp, lineHeight = 22.sp),
            color = scheme.onBackground,
        )
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
    }
}

/** O quanto da marca tinge o turno destacado. */
private const val FLASH_ALPHA = 0.18f

/** A margem lateral do chat: a faixa da pessoa a desfaz para ir de uma borda da tela à outra. */
internal val CHAT_MARGIN = 16.dp

/** Estende o conteúdo [by] para cada lado, por cima da margem do pai. */
internal fun Modifier.bleed(by: Dp): Modifier =
    layout { measurable, constraints ->
        val extra = by.roundToPx()
        val width = constraints.maxWidth + 2 * extra
        val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
        layout(constraints.maxWidth, placeable.height) { placeable.place(-extra, 0) }
    }

/** O pedido que não deu certo: o motivo e, se houver texto, "Tentar de novo" sem perdê-lo ("Enviar mesmo assim" no dado sensível). */
@Composable
internal fun ErrorBubble(
    message: ChatMessage.Error,
    onRetry: (() -> Unit)?,
    /** O atalho para "Provedores" ou "Agentes", oferecido nos erros do modelo da pessoa (chave apagada ou recusada, modelo aposentado). */
    onOpenModels: ((ModelSettingsTarget) -> Unit)? = null,
) {
    val scheme = MaterialTheme.colorScheme
    Column(
        Modifier
            .fillMaxWidth()
            .border(1.dp, scheme.error.copy(alpha = 0.4f), RoundedCornerShape(5.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Text(text = message.text, color = scheme.error, fontSize = 13.sp, lineHeight = 20.sp)
        val code = message.failureCode
        if (onOpenModels != null && code?.modelSettings == true) {
            ModelSettingsLink({ onOpenModels(modelSettingsTarget(code.code, message.text)) })
        }
        val sensitive = code == ChatFailureCode.SensitiveData
        if (onRetry != null && message.retryText.isNotEmpty()) {
            Row(
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(role = Role.Button, onClick = onRetry),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SvgIcon(
                    if (sensitive) ChatIcons.send else ChatIcons.retry,
                    size = 14.dp,
                    color = scheme.onBackground,
                    strokeWidth = 2f,
                    modifier = Modifier.clearAndSetSemantics {},
                )
                Text(
                    text = if (sensitive) SENSITIVE_DATA_SEND_ANYWAY else "Tentar de novo",
                    color = scheme.onBackground,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

/** A prévia de cada registro que um pedido criou, alterou ou apagou (C1 Linha Pura): cápsula ou glifo neutro, título em cima e mudança em mono embaixo. */
@Composable
internal fun EntityRows(
    entities: List<RequestEntity>,
    links: ChatEntityLinks,
    onOpened: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (entities.isEmpty()) return
    val scheme = MaterialTheme.colorScheme
    val faint = braidTokens().faint
    Column(modifier.fillMaxWidth().padding(top = 10.dp).semantics { contentDescription = "Registros desta resposta" }) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
        entities.forEachIndexed { index, entity ->
            val open = links.opener(entity)
            val deleted = entity.operation == RequestOperation.Delete
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .then(
                            if (open != null) {
                                Modifier.clickable(role = Role.Button) {
                                    open()
                                    onOpened()
                                }
                            } else {
                                Modifier
                            },
                        ).padding(vertical = 8.dp)
                        .semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (entity.kind == EntityKind.Artifact) {
                    val artifactType = entity.artifactType ?: ArtifactType.Text
                    TypeCapsule(
                        hue = artifactTypeHue(artifactType.code),
                        label = artifactTypeLabel(artifactType),
                        glyph = DocumentIcons.capsuleGlyph(artifactType.code),
                    )
                } else {
                    Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                        SvgIcon(BraidIcons.calendarDays, size = 15.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.8f)
                    }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        text = entity.name,
                        color = if (deleted) scheme.onSurfaceVariant else scheme.onBackground,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                        textDecoration = if (deleted) TextDecoration.LineThrough else null,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = chatEntityText(entity),
                        color = scheme.onSurfaceVariant,
                        fontFamily = BraidMonoFont,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                    )
                }
                if (open != null) SvgIcon(BraidIcons.chevronRight, size = 14.dp, color = faint, strokeWidth = 2f)
            }
            if (index < entities.lastIndex) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 30.dp)
                        .height(1.dp)
                        .background(scheme.outline),
                )
            }
        }
    }
}

/** A resposta escrita de um pedido por passos: quando ele termina bem, ou a pergunta em que o agente parou (ADR 0046). */
internal fun processText(request: AgentRequest): String? =
    request.message?.takeIf { isTurnAnswered(request.status, request.message) && it.isNotEmpty() }

/**
 * Se um pedido por passos deixa algo na conversa. Enquanto roda, nada: o passo atual vai na linha de status do campo e os
 * demais ficam na aba "Processo". Terminado, vale o que há para ler: a resposta, as linhas de uma consulta ou os registros
 * que ele gravou (um pedido que falhou ou foi cancelado pode ter gravado algo antes de parar).
 */
internal fun processAnswerShows(request: AgentRequest?): Boolean {
    if (request == null || isTurnRunning(request.status, request.message)) return false
    return processText(request) != null ||
        request.steps.any { it.result != null } ||
        request.entities.isNotEmpty() ||
        request.scheduledTasks.isNotEmpty()
}

/** O que entra na conversa: os passos do Hermes e do modelo e o pedido por passos sem nada para ler ficam na aba "Processo". */
internal fun ChatMessage.inConversation(): Boolean =
    when (this) {
        is ChatMessage.AgentSteps -> false
        is ChatMessage.Process -> processAnswerShows(request)
        else -> true
    }

/** O que a linha de status diz de um pedido por passos antes de o servidor desdobrá-lo. */
private const val UNDERSTANDING = "Entendendo o pedido"

/**
 * O passo em que o pedido em andamento está, para a linha de status do campo (`pendingStepLabel` do web). No pedido por
 * passos é o passo que roda, senão o próximo da fila, senão o último. No Hermes e no modelo é a ferramenta ou o pensamento
 * em curso, senão o último. Sem passo nenhum, o rótulo do pedido ("Realizando processos", o nome do modelo) ou "Pensando".
 */
internal fun pendingStepLabel(
    messages: List<ChatMessage>,
    pending: ChatPending,
): String {
    for (message in messages) {
        if (message is ChatMessage.Process && message.id == "${pending.id}-process") {
            val steps = message.request?.steps.orEmpty()
            val current =
                steps.firstOrNull { it.status == TaskStatus.Running }
                    ?: steps.firstOrNull { isOpenAgentStatus(it.status) }
                    ?: steps.lastOrNull()
            return current?.label ?: UNDERSTANDING
        }
        if (message is ChatMessage.AgentSteps && message.id == "${pending.id}-steps") {
            val current = message.steps.lastOrNull { it.status == TraceStatus.Running } ?: message.steps.lastOrNull()
            if (current != null) return current.label
        }
    }
    return pending.label ?: "Pensando"
}

/**
 * O que um pedido por passos terminado deixa na conversa (canvas "Chat com o Hermes — conversa limpa", opção B): a resposta
 * lida como markdown, como a fala do agente (`ChatAnswer`), só o texto (sem o robô e o nome sobre ela), com as linhas da consulta quando houve uma, e a prévia de cada registro criado
 * ou alterado. Sem título, sem lista de passos e sem cancelar: o cancelar é o quadrado no lugar da seta do campo.
 */
@Composable
internal fun ProcessAnswer(
    request: AgentRequest,
    links: ChatEntityLinks,
    onOpenEntity: () -> Unit,
    onChoose: ((String) -> Unit)? = null,
    activations: Map<String, ScheduledActivation> = emptyMap(),
    onActivate: (String) -> Unit = {},
    /** A pergunta do Roteador que este turno é, com o que já foi respondido. */
    question: QuestionState? = null,
    /** Toca numa opção da pergunta, pelo id dela. */
    onAnswer: ((String) -> Unit)? = null,
    companies: List<ModelCompany> = emptyList(),
    /** A resposta acaba de chegar: o ícone de quem respondeu se desenha. */
    fresh: Boolean = false,
) {
    val query = request.steps.firstOrNull { it.result != null }?.result
    val text = processText(request)
    val answered = isTurnAnswered(request.status, request.message)
    val options = if (answered) request.options else emptyList()
    Column(Modifier.fillMaxWidth()) {
        if (answered && (text != null || query != null)) ReplyHeader(replierOf(options, request.agent), request.project, draw = fresh)
        if (text != null || query != null) {
            if (options.isNotEmpty()) {
                RouterQuestion(text.orEmpty(), options, question?.reply, onAnswer.takeIf { question?.tappable == true })
            } else if (text != null) {
                ChatAnswer(text, onChoose = onChoose)
            }
            if (query != null) QueryRows(query, Modifier.padding(top = if (text != null) 8.dp else 0.dp))
        }
        EntityRows(request.entities, links, onOpenEntity)
        ScheduledTaskCards(request.scheduledTasks, activations, links, onOpenEntity, onActivate)
        if (options.isNotEmpty()) {
            if (question?.waiting == true) ReplyFooter(ReplyTexts.AWAITING)
        } else if (answered) {
            request.answeredBy?.let { replyFooter(companies, it) }?.let { ReplyFooter(it) }
        }
    }
}

/** As linhas que uma consulta devolveu, numa tabela que rola de lado (o chat e o painel do assistente a mostram). */
@Composable
internal fun QueryRows(
    query: QueryTable,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    Column(modifier.semantics { contentDescription = "Resultado da consulta" }) {
        if (query.rows.isEmpty()) {
            Text(text = "Nenhum resultado.", color = scheme.onSurfaceVariant, fontSize = 12.sp)
        } else {
            Column(Modifier.horizontalScroll(rememberScrollState())) {
                Row { for (column in query.columns) QueryCell(column, header = true) }
                for (row in query.rows) Row { for (cell in row) QueryCell(cell, header = false) }
            }
        }
        if (query.truncated) {
            Text(
                text = "Mostrando só as primeiras linhas.",
                color = scheme.onSurfaceVariant,
                fontSize = 12.sp,
                modifier = Modifier.padding(top = 6.dp),
            )
        }
    }
}

@Composable
private fun QueryCell(
    text: String,
    header: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    Text(
        text = text,
        modifier = Modifier.widthIn(min = 88.dp).padding(end = 8.dp, top = 4.dp, bottom = 4.dp),
        color = if (header) scheme.onSurfaceVariant else scheme.onBackground,
        fontSize = 12.sp,
        fontWeight = if (header) FontWeight.SemiBold else FontWeight.Normal,
        maxLines = 1,
    )
}
