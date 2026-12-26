package app.braid.mobile.domain.thread

import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.chat.LocalResponder
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.timeline.scheduleLabel
import java.time.Instant

/*
 * A thread (ADR 0045): o fio a que toda execução de agente pertence. A thread guarda a situação (uma das quatro, nunca nula) e
 * mostra o status da última execução. Port de `apps/web/src/lib/threads/thread-groups.ts`; as saídas das funções do web são
 * conferidas pela fixture `threads-model`.
 */

/**
 * A situação da thread: o que a pessoa decidiu (as três primeiras escolhas do seletor) e [Routines], que é do servidor (a tarefa
 * agendada que ainda vale) e a pessoa não escolhe. Toda thread tem uma; a linha antiga sem situação se lê como [AwaitingReview].
 */
enum class ThreadSituation(
    val code: String,
    /** O nome no seletor do detalhe e o título do grupo da lista. */
    val label: String,
) {
    AwaitingReview("awaiting_review", "Aguardando revisão"),
    Reserved("reserved", "Reservadas"),
    Routines("routines", "Rotinas"),
    Finished("finished", "Finalizadas"),
    ;

    companion object {
        /** Um código ausente ou que o app não conhece vale [AwaitingReview], como o servidor lê a linha antiga. */
        fun fromCode(code: String?): ThreadSituation = entries.firstOrNull { it.code == code } ?: AwaitingReview
    }
}

/** As situações que a pessoa escolhe no seletor do detalhe, na ordem do menu; [ThreadSituation.Routines] não está nele. */
val CHOOSABLE_SITUATIONS: List<ThreadSituation> =
    listOf(ThreadSituation.AwaitingReview, ThreadSituation.Reserved, ThreadSituation.Finished)

/** O aviso quando o servidor recusa a escolha da situação (da thread, ou da execução pelo detalhe dela): `SITUATION_FAILURE` do web. */
const val SITUATION_FAILED_TEXT = "Não foi possível guardar a situação. Tente de novo."

/** De que jeito o agendamento da thread dispara: uma vez só, ou repetindo (por regra ou por cron). */
enum class ThreadScheduleMode(
    val code: String,
) {
    Once("once"),
    Repeat("repeat"),
    Cron("cron"),
    ;

    companion object {
        /** Um modo que o app não conhece vale como repetição: só "de uma vez" tem o tratamento à parte. */
        fun fromCode(code: String): ThreadScheduleMode = entries.firstOrNull { it.code == code } ?: Repeat
    }
}

/** O agendamento que ainda vale numa thread de tarefa agendada (`ThreadDto.schedule`). */
data class ThreadSchedule(
    val mode: ThreadScheduleMode,
    val nextRunAt: Instant?,
    /** Um agente criou ou alterou a tarefa e ela só roda depois de ativada (ADR 0081). */
    val awaitingActivation: Boolean = false,
)

/**
 * O agendamento no detalhe (`ThreadDetailDto.schedule`): a regra, a instrução e o agente que a executa. A linha Agenda das
 * Informações é a regra em uma linha ([scheduleLabel]); o campo `description` do contrato é a instrução, não a agenda.
 */
data class ThreadScheduleDetail(
    val mode: ThreadScheduleMode,
    val nextRunAt: Instant?,
    /** A regra de quando dispara; nula se o app não a entende (modo ou frequência novos). */
    val rule: Schedule?,
    /** A instrução que a rotina dá ao agente (`description` do contrato). */
    val instruction: String,
    val agentName: String,
    val awaitingActivation: Boolean = false,
) {
    /** A agenda em uma linha, "Todo dia · 08:00"; vazia sem a regra. */
    val agenda: String get() = rule?.let(::scheduleLabel).orEmpty()
}

/** Os grupos da lista, na ordem da tela: o que espera a pessoa primeiro. */
enum class ThreadGroup(
    val title: String,
    val situation: ThreadSituation,
) {
    AwaitingReview("Aguardando revisão", ThreadSituation.AwaitingReview),
    Reserved("Reservadas", ThreadSituation.Reserved),
    Routines("Rotinas", ThreadSituation.Routines),
    Finished("Finalizadas", ThreadSituation.Finished),
}

data class Thread(
    val id: String,
    /** `chat`, `local`, `run` ou `routine`. */
    val kind: String,
    val title: String?,
    val projectId: String,
    val situation: ThreadSituation,
    /** O agendamento que ainda vale; nulo na thread comum e na rotina cancelada. */
    val schedule: ThreadSchedule? = null,
    /** O status da última execução; nulo só na thread agendada que ainda não disparou. */
    val status: AgentRunStatus?,
    val phase: String?,
    val lastRunKind: String?,
    /** A última execução: a seta da faixa Em andamento abre a conversa no momento dela; nula na thread agendada que ainda não disparou. */
    val lastRunId: String? = null,
    val runCount: Int,
    val createdAt: Instant,
    val updatedAt: Instant,
    /** Na conversa local, o programa do computador que respondeu. */
    val local: LocalResponder? = null,
) {
    val awaitingActivation: Boolean get() = schedule?.awaitingActivation == true

    /** A ativação aceita vale na hora; o próximo disparo vem da releitura. */
    fun activated(): Thread = copy(schedule = schedule?.copy(awaitingActivation = false))
}

/** A thread com as execuções dela, da mais antiga para a mais nova. */
data class ThreadDetail(
    val thread: Thread,
    val runs: List<AgentRun>,
    /** O agendamento por extenso; nulo onde [Thread.schedule] é nulo. */
    val schedule: ThreadScheduleDetail? = null,
)

data class ThreadPage(
    val items: List<Thread>,
    val nextCursor: String?,
)

class ThreadNotFoundException(
    cause: Throwable? = null,
) : Exception("Thread não encontrada.", cause)

fun groupOf(thread: Thread): ThreadGroup = ThreadGroup.entries.first { it.situation == thread.situation }

fun groupThreads(threads: List<Thread>): Map<ThreadGroup, List<Thread>> = threads.groupBy(::groupOf)

/**
 * A thread tem agendamento em pé (a rotina, ou a agendada de uma vez que ainda não disparou até o fim): o servidor recusa trocar
 * a situação dela (409) e a única saída é cancelar a rotina. A situação Rotinas vale o mesmo, para o dado que chega sem o
 * agendamento. A rotina cancelada tem [Thread.schedule] nulo e fica em Finalizadas: volta a ser uma thread comum.
 */
fun isScheduled(thread: Thread): Boolean = thread.schedule != null || thread.situation == ThreadSituation.Routines

/** A situação da thread se muda pelo seletor do detalhe e pelo gesto da lista. */
fun canChangeSituation(thread: Thread): Boolean = !isScheduled(thread)

/** A thread de agenda de uma vez que ainda não disparou: a linha diz "Agendada", com o relógio. */
fun isAwaitingFirstFire(thread: Thread): Boolean = thread.schedule?.mode == ThreadScheduleMode.Once && thread.status == null

/** Para onde a linha foi arrastada. */
enum class SwipeDirection { Right, Left }

/**
 * A situação a que o gesto leva a thread, ou nulo se ela não desliza (a rotina e a agendada de uma vez). Para a direita:
 * Finalizar, e em Finalizadas, voltar a Aguardando revisão. Para a esquerda: Reservar, e em Reservadas, voltar a Aguardando revisão.
 */
fun swipeTarget(
    thread: Thread,
    direction: SwipeDirection,
): ThreadSituation? {
    if (!canChangeSituation(thread)) return null
    return when (direction) {
        SwipeDirection.Right ->
            if (thread.situation == ThreadSituation.Finished) ThreadSituation.AwaitingReview else ThreadSituation.Finished
        SwipeDirection.Left ->
            if (thread.situation == ThreadSituation.Reserved) ThreadSituation.AwaitingReview else ThreadSituation.Reserved
    }
}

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

/** A thread anda para a gaveta de execução: roda, ou parou numa pergunta e espera a resposta (`isThreadActive` do web, ADR 0046). */
fun isThreadActive(thread: Thread): Boolean = thread.status?.ongoing == true

/** A thread parou numa pergunta do agente: a seta da execução fica na cor de atenção (`awaitsReply` do web). */
fun awaitsReply(thread: Thread): Boolean = thread.status?.awaitsReply == true

interface ThreadRepository {
    /** Uma página de threads, da atividade mais recente para a mais antiga. */
    suspend fun page(
        limit: Int,
        cursor: String? = null,
    ): ThreadPage

    /** A thread com as execuções; 404 e 403 sobem como [ThreadNotFoundException]. */
    suspend fun get(threadId: String): ThreadDetail

    /** Decide a thread (uma das três que a pessoa escolhe); vale a última gravação. Devolve a thread como ficou. */
    suspend fun setSituation(
        threadId: String,
        situation: ThreadSituation,
    ): ThreadDetail
}
