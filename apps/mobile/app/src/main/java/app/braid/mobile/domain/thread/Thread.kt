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

/**
 * O valor do seletor da situação, o mesmo do status da tarefa: as três situações que a pessoa escolhe e [None], a thread sem
 * marcação. [code] é o valor do web (`SituationChoice`). O seletor do detalhe e o da lista de threads usam este.
 */
enum class SituationChoice(
    val code: String,
    val situation: ThreadSituation?,
) {
    AwaitingReview("awaiting_review", ThreadSituation.AwaitingReview),
    Reserved("reserved", ThreadSituation.Reserved),
    Finished("finished", ThreadSituation.Finished),
    None("none", null),
}

/** Uma escolha: [label] é o nome na lista; [current] é o nome no botão, quando é a situação da thread. */
data class SituationChoiceOption(
    val choice: SituationChoice,
    val label: String,
    val current: String,
)

/** As escolhas, na ordem da lista (`situationChoices` do web). A que limpa se chama "Sem marcação", e "Padrão (Rotinas)" na rotina. */
fun situationChoices(kind: String): List<SituationChoiceOption> {
    val none = if (kind == "routine") "Padrão (Rotinas)" else "Sem marcação"
    return listOf(
        SituationChoiceOption(SituationChoice.AwaitingReview, "Aguardar revisão", "Aguardando revisão"),
        SituationChoiceOption(SituationChoice.Reserved, "Reservar", "Reservada"),
        SituationChoiceOption(SituationChoice.Finished, "Finalizar", "Finalizada"),
        SituationChoiceOption(SituationChoice.None, none, none),
    )
}

/** A situação que o seletor mostra: a rotina em Rotinas (o padrão dela) e a thread sem situação valem [SituationChoice.None]. */
fun situationChoiceOf(situation: ThreadSituation?): SituationChoice =
    when (situation) {
        ThreadSituation.AwaitingReview -> SituationChoice.AwaitingReview
        ThreadSituation.Reserved -> SituationChoice.Reserved
        ThreadSituation.Finished -> SituationChoice.Finished
        ThreadSituation.Routines, null -> SituationChoice.None
    }

/** A situação que a linha mostra na hora, antes de o servidor responder: limpar a rotina a devolve a Rotinas (`shownSituation` do web). */
fun shownSituation(
    kind: String,
    situation: ThreadSituation?,
): ThreadSituation? = situation ?: ThreadSituation.Routines.takeIf { kind == "routine" }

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
    /** A última execução: o balão da lista abre a conversa no momento dela; nula na rotina que ainda não disparou. */
    val lastRunId: String? = null,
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

/** As threads da faixa Em andamento, na ordem da lista: as de qualquer tipo ativas (`activeThreads` do web). */
fun activeThreads(threads: List<Thread>): List<Thread> = threads.filter(::isThreadActive)

/** A thread parou numa pergunta do agente: o balão da linha vira "Responder" (`awaitsReply` do web). */
fun awaitsReply(thread: Thread): Boolean = thread.status == AgentRunStatus.AwaitingUser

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
