package app.braid.mobile.domain.thread

import app.braid.mobile.domain.chat.LocalResponder
import app.braid.mobile.domain.chat.localName

/*
 * A conversa de leitura das threads que não são chat (spec 364, #368). Port de `apps/web/src/lib/threads/thread-conversation.ts`;
 * as saídas das funções do web são conferidas pela fixture `thread-conversation-model`.
 */

/** Quantas execuções entram por página da leitura: a conversa de cada uma é uma leitura do log. */
const val CONVERSATION_PAGE_SIZE = 10

/** Só a thread de chat tem o chat por conversa; as outras abrem a leitura. */
fun opensReading(kind: String): Boolean = kind != "chat"

/**
 * O tipo que a linha de status diz. O deploy não é um tipo de thread (é uma execução dentro do pedido solto): a thread `run`
 * de deploy se chama Deploy.
 */
fun threadKindLabel(
    kind: String,
    runKinds: List<String>,
    local: LocalResponder?,
): String =
    when (kind) {
        "routine" -> "Rotina"
        "local" -> localName(local)
        "chat" -> "Chat"
        else -> if (runKinds.contains("deploy")) "Deploy" else "Pedido solto"
    }

/**
 * O destino do balão da linha da lista ([forReply] verdadeiro: ele vira "Responder" quando a thread de chat espera a resposta e
 * o chat abre com o foco no campo) ou da seta da faixa Em andamento ([forReply] falso), no momento da última execução. A
 * rotina que ainda não disparou não tem conversa a abrir: nulo.
 */
fun rowConversation(
    thread: Thread,
    forReply: Boolean,
): ConversationTarget? {
    val runId = thread.lastRunId ?: return null
    return conversationTarget(thread.kind, thread.id, runId, reply = forReply && awaitsReply(thread))
}

/**
 * Onde a janela de execuções começa (o índice da primeira mostrada): as mais novas primeiro, mais uma página a cada "Mostrar
 * anteriores", e sempre até a execução que a âncora pediu, que não pode ficar de fora.
 */
fun conversationStart(
    total: Int,
    pages: Int,
    anchorIndex: Int?,
): Int {
    val byPages = maxOf(0, total - pages * CONVERSATION_PAGE_SIZE)
    return if (anchorIndex == null) byPages else minOf(byPages, maxOf(0, anchorIndex))
}

/**
 * O `#n` do bloco. A API devolve só as 200 execuções mais recentes da thread: o número sai da contagem da thread, não da posição
 * na lista.
 */
fun blockNumber(
    runCount: Int,
    loaded: Int,
    index: Int,
): Int = maxOf(0, runCount - loaded) + index + 1
