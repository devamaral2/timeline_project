package app.braid.mobile.domain.thread

import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.generativeui.answerText
import app.braid.mobile.domain.request.agentRunErrorText

/*
 * As regras do detalhe da thread (spec 364, #369). Port de `apps/web/src/lib/threads/thread-detail.ts`; as saídas das funções do
 * web são conferidas pela fixture `thread-detail-model`. As escolhas da situação ficam em `Thread.kt`, com as da lista.
 */

private fun oneLine(text: String): String = text.replace(Regex("\\s+"), " ").trim()

private fun firstFilledLine(text: String): String = text.lines().firstOrNull { it.isNotBlank() }.orEmpty()

/**
 * O trecho de uma linha da execução: a pergunta em que o agente parou, o motivo da falha ou a primeira linha da resposta
 * (`result.text`). Vazio nas demais (na fila, rodando, sem resposta registrada).
 */
fun runExcerpt(run: AgentRun): String =
    when (run.status) {
        AgentRunStatus.AwaitingUser -> oneLine(run.meta.askUser.orEmpty())
        AgentRunStatus.Failed -> oneLine(agentRunErrorText(run.error.orEmpty()))
        AgentRunStatus.Succeeded -> oneLine(firstFilledLine(answerText(run.resultText.orEmpty())))
        else -> ""
    }

/** Sem pergunta do agente, a execução que aguarda a pessoa espera a aprovação de um pedido: não há o que responder escrevendo. */
fun asksReply(run: AgentRun): Boolean = run.status.awaitsReply && !run.meta.askUser.isNullOrBlank()

/** O nome do link que leva do detalhe da thread ao momento da execução na conversa. */
fun conversationLabel(run: AgentRun): String =
    when {
        asksReply(run) -> "Responder na conversa"
        run.status.awaitsReply -> "Ver o pedido de aprovação na conversa"
        else -> "Abrir na conversa"
    }

/** A pergunta do aviso "Aguardando resposta do usuário": só a thread nesse status a tem, e vem da última execução (vazia se faltar). */
fun awaitingQuestion(detail: ThreadDetail): String? {
    if (!awaitsReply(detail.thread)) return null
    val last = detail.runs.lastOrNull()
    return oneLine(last?.meta?.askUser.orEmpty())
}

/** Para onde um link para a conversa leva: o chat (no turno da execução, com o foco no "Responder") ou a leitura da thread. */
sealed interface ConversationTarget {
    data class Chat(
        val threadId: String,
        val runId: String?,
        val focus: Boolean,
    ) : ConversationTarget

    data class Reading(
        val threadId: String,
        val runId: String?,
    ) : ConversationTarget
}

/** O destino do link da thread, no momento de [runId] quando há um. Só a thread de chat tem campo de resposta: [reply] vale nela. */
fun conversationTarget(
    kind: String,
    threadId: String,
    runId: String?,
    reply: Boolean,
): ConversationTarget =
    if (opensReading(kind)) ConversationTarget.Reading(threadId, runId) else ConversationTarget.Chat(threadId, runId, focus = reply)
