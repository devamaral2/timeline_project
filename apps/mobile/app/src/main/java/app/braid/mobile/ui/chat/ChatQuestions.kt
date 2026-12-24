package app.braid.mobile.ui.chat

import app.braid.mobile.domain.request.TraceKind
import app.braid.mobile.domain.request.TraceStatus
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.isSuccessAgentStatus

/*
 * A pergunta do Roteador na conversa (spec #509), lida das linhas dela: com o que foi respondida, o que sai quando a resposta
 * não chegou à API e quando o Roteador ainda escolhe (as regras de `chat-replies.ts` do web).
 */

/** Uma pergunta do Roteador na tela. */
data class QuestionState(
    /** O texto com que foi respondida, por uma opção tocada ou escrevendo; nulo enquanto espera. */
    val reply: String?,
    /** Ainda espera a resposta desta conversa: o campo convida a escrever. */
    val waiting: Boolean,
    /** As opções aceitam o toque: a pergunta espera e nada está em andamento. */
    val tappable: Boolean,
)

/** A mensagem da pessoa que o servidor aceitou (ou está aceitando, a [pendingId]) como o turno dela. */
private fun List<ChatMessage>.sent(
    id: String,
    pendingId: String?,
): Boolean = id == pendingId || any { it.id == "$id-process" }

/**
 * O turno da mensagem terminou sem resposta (falhou ou foi cancelado). Sem rede não se sabe: ele pode estar rodando, e o
 * reenvio da mesma mensagem o retoma.
 */
private fun List<ChatMessage>.unanswered(id: String): Boolean =
    any { it is ChatMessage.Error && it.id == "$id-error" && !it.reuseMessageId }

/**
 * O texto com que a pergunta da posição [index] foi respondida; nulo enquanto ela espera. Um envio que a API não aceitou, ou
 * cujo turno terminou sem resposta, não responde.
 */
fun replyText(
    messages: List<ChatMessage>,
    index: Int,
    pendingId: String?,
): String? =
    messages
        .drop(index + 1)
        .filterIsInstance<ChatMessage.User>()
        .firstOrNull { messages.sent(it.id, pendingId) && !messages.unanswered(it.id) }
        ?.text

/** Tira as tentativas de responder a pergunta da execução [runId] que a API não aceitou, com o aviso delas. */
fun withoutUnsentAnswers(
    messages: List<ChatMessage>,
    runId: String,
): List<ChatMessage> {
    val dropped =
        messages
            .filterIsInstance<ChatMessage.User>()
            .filter { it.answerTo?.runId == runId && !messages.sent(it.id, null) }
            .flatMap { listOf(it.id, "${it.id}-error") }
            .toSet()
    return messages.filter { it.id !in dropped }
}

/**
 * O pedido [pendingId] ainda está com o Roteador: aceito e sem a primeira leitura, ou com o roteamento em curso no rastro. A
 * opção tocada de uma pergunta vai direto ao agente dela, sem ele.
 */
fun choosingAgent(
    messages: List<ChatMessage>,
    pendingId: String,
): Boolean {
    if (messages.any { it is ChatMessage.User && it.id == pendingId && it.answerTo != null }) return false
    val process = messages.firstOrNull { it.id == "$pendingId-process" } as? ChatMessage.Process ?: return false
    val request = process.request ?: return true
    return request.trace
        ?.entries
        .orEmpty()
        .any { it.kind == TraceKind.Routing && it.status == TraceStatus.Running }
}

/** As perguntas do Roteador na conversa, pelo id da caixa de processo de cada uma. */
internal fun questionsOf(state: ChatUiState): Map<String, QuestionState> =
    buildMap {
        state.messages.forEachIndexed { index, message ->
            val request = (message as? ChatMessage.Process)?.request ?: return@forEachIndexed
            if (request.options.isEmpty()) return@forEachIndexed
            val reply = replyText(state.messages, index, state.pending?.id)
            // Relida a conversa, a pergunta que um turno sem resposta fechou chega como concluída e segue aceitando resposta.
            val open = request.status == TaskStatus.Waiting || isSuccessAgentStatus(request.status)
            val waiting =
                reply == null &&
                    open &&
                    request.id == state.taskId &&
                    !state.readOnly &&
                    state.agentMode == null
            put(message.id, QuestionState(reply, waiting, waiting && state.ready && state.pending == null && request.runId != null))
        }
    }
