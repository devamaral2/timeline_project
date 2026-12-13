package app.braid.mobile.domain.thread

import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunStatus
import java.time.Instant

/*
 * A thread (ADR 0045): o fio a que toda execução de agente pertence. A thread guarda a decisão da pessoa e mostra o status da
 * última execução. Port de `apps/web/src/lib/threads/thread-groups.ts`; as saídas das funções do web são conferidas pela
 * fixture `threads-model`.
 */

/**
 * A decisão sobre a thread. [Routines] é do servidor (a tarefa agendada), a pessoa não a escolhe; as outras três são os botões
 * "Aguardar revisão", "Reservar" e "Finalizar".
 */
enum class ThreadSituation(
    val code: String,
) {
    AwaitingReview("awaiting_review"),
    Reserved("reserved"),
    Routines("routines"),
    Finished("finished"),
    ;

    companion object {
        fun fromCode(code: String?): ThreadSituation? = entries.firstOrNull { it.code == code }
    }
}

/** A decisão que a pessoa pode tomar: nome do botão e o texto dele já ligado, na ordem em que os controles aparecem. */
enum class ThreadChoice(
    val situation: ThreadSituation,
    val label: String,
    val done: String,
) {
    AwaitReview(ThreadSituation.AwaitingReview, "Aguardar revisão", "Aguardando revisão"),
    Reserve(ThreadSituation.Reserved, "Reservar", "Reservada"),
    Finish(ThreadSituation.Finished, "Finalizar", "Finalizada"),
}

/** Os grupos da lista, na ordem da tela: o que espera a pessoa primeiro. */
enum class ThreadGroup(
    val title: String,
) {
    AwaitingReview("Aguardando revisão"),
    Routines("Rotinas"),
    Reserved("Reservados"),
    Finished("Finalizadas"),
    Recent("Recentes"),
}

data class Thread(
    val id: String,
    /** `chat`, `local`, `run` ou `routine`. */
    val kind: String,
    val title: String?,
    val projectId: String,
    val situation: ThreadSituation?,
    /** O status da última execução; nulo só na rotina que ainda não disparou. */
    val status: AgentRunStatus?,
    val phase: String?,
    val lastRunKind: String?,
    val runCount: Int,
    val createdAt: Instant,
    val updatedAt: Instant,
)

/** A thread com as execuções dela, da mais antiga para a mais nova. */
data class ThreadDetail(
    val thread: Thread,
    val runs: List<AgentRun>,
)

data class ThreadPage(
    val items: List<Thread>,
    val nextCursor: String?,
)

class ThreadNotFoundException(
    cause: Throwable? = null,
) : Exception("Thread não encontrada.", cause)

fun groupOf(thread: Thread): ThreadGroup =
    when (thread.situation) {
        ThreadSituation.AwaitingReview -> ThreadGroup.AwaitingReview
        ThreadSituation.Routines -> ThreadGroup.Routines
        ThreadSituation.Reserved -> ThreadGroup.Reserved
        ThreadSituation.Finished -> ThreadGroup.Finished
        null -> ThreadGroup.Recent
    }

fun groupThreads(threads: List<Thread>): Map<ThreadGroup, List<Thread>> = threads.groupBy(::groupOf)

/** O título da lista: o da thread, ou um nome pelo tipo quando ninguém o deu. */
fun threadTitle(thread: Thread): String {
    thread.title
        ?.trim()
        ?.takeIf { it.isNotEmpty() }
        ?.let { return it }
    return when (thread.kind) {
        "routine" -> "Rotina sem nome"
        "chat" -> "Conversa sem título"
        else -> "Execução sem pedido"
    }
}

fun runCountLabel(count: Int): String =
    when (count) {
        0 -> "sem execuções"
        1 -> "1 execução"
        else -> "$count execuções"
    }

/** A thread ainda anda: a última execução está na fila ou rodando. É o que liga a releitura de 3 s (aguardando resposta não liga). */
fun isThreadRunning(thread: Thread): Boolean = thread.status?.active == true

/** A thread conta na faixa Em andamento: roda, ou parou numa pergunta e espera a resposta (`isThreadActive` do web, ADR 0046). */
fun isThreadActive(thread: Thread): Boolean = thread.status?.ongoing == true

/** O que o controle "Limpar" faz: devolve a thread a Recentes (ou a Rotinas, na rotina). Só vale com uma decisão a limpar. */
fun canClear(thread: Thread): Boolean =
    thread.situation != null && !(thread.kind == "routine" && thread.situation == ThreadSituation.Routines)

interface ThreadRepository {
    /** Uma página de threads, da atividade mais recente para a mais antiga. */
    suspend fun page(
        limit: Int,
        cursor: String? = null,
    ): ThreadPage

    /** A thread com as execuções; 404 e 403 sobem como [ThreadNotFoundException]. */
    suspend fun get(threadId: String): ThreadDetail

    /** Decide a thread, ou a limpa com `null`; vale a última gravação. Devolve a thread como ficou. */
    suspend fun setSituation(
        threadId: String,
        situation: ThreadSituation?,
    ): ThreadDetail
}
