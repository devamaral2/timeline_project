package app.braid.mobile.domain.reminder

import app.braid.mobile.domain.session.SessionRepository
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.task.TaskRepository
import app.braid.mobile.domain.task.endsReminders
import app.braid.mobile.domain.time.AppClock
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.time.Duration
import java.time.Instant

/** De quanto em quanto tempo a fonte dos lembretes é relida com o app aberto. */
val REFRESH_INTERVAL: Duration = Duration.ofMinutes(5)

/**
 * Quantos alarmes ficam agendados ao mesmo tempo; o Android limita os de um app (500 em muitos aparelhos) e o cálculo
 * já olha só 31 dias adiante, então 100 deixa folga para os outros alarmes do aparelho.
 */
const val MAX_SCHEDULED_ALARMS = 100

sealed interface RefreshOutcome {
    data object Refreshed : RefreshOutcome

    /** Nenhuma das duas listas respondeu: nada mudou, nem os alarmes já agendados. */
    data object Failed : RefreshOutcome
}

/**
 * Lê a fonte dos lembretes (a agenda das últimas 24 h aos próximos 31 dias e a lista de acompanhadas), mostra o que
 * venceu, agenda o que vem e marca o que já foi tratado, uma vez só. Tudo o que toca o sistema Android passa pelas
 * interfaces de [ReminderPorts.kt]; o cálculo é o de [Reminders.kt].
 */
class ReminderSync(
    private val tasks: TaskRepository,
    private val alarms: ReminderAlarms,
    private val notifier: ReminderNotifier,
    private val fired: FiredKeysStore,
    private val readKeys: ReadKeysStore,
    private val schedule: ReminderScheduleStore,
    private val session: SessionRepository,
    private val clock: AppClock,
    private val maxScheduled: Int = MAX_SCHEDULED_ALARMS,
) {
    /**
     * O que já foi tratado, os alarmes e o cronograma mudam um de cada vez: o alarme que dispara e a releitura não podem
     * mostrar o mesmo lembrete duas vezes. Nada que dependa da rede ou da tela roda com ele preso: o alarme espera por
     * ele, e numa rede lenta o lembrete só apareceria depois da releitura, ou nunca (o sistema encerra o receptor).
     */
    private val mutex = Mutex()

    /** Uma leitura da fonte por vez, com a rede: uma leitura velha nunca passa por cima de uma nova. */
    private val reading = Mutex()

    /** Muda a cada [clear]: a leitura que começou antes de sair da conta não agenda nada depois. */
    private var account = 0

    suspend fun refresh(): RefreshOutcome =
        reading.withLock {
            val readingFor = mutex.withLock { account }
            val sources = loadReminderSources(tasks, clock.now()) ?: return@withLock RefreshOutcome.Failed
            // Marcado como tratado, o lembrete não aparece outra vez: quem cancela a releitura (a tela saiu de vista, o tempo
            // do alarme acabou) não pode parar entre marcar e mostrar.
            withContext(NonCancellable) {
                val due = mutex.withLock { if (account == readingFor) apply(sources) else null }
                for (reminder in due.orEmpty()) attempt { notifier.show(reminder) }
                if (due == null) RefreshOutcome.Failed else RefreshOutcome.Refreshed
            }
        }

    /** Guarda o que a fonte diz (tratados, alarmes, cronograma) e devolve o que é para mostrar agora. */
    private suspend fun apply(sources: ReminderSources): List<Reminder> {
        val now = clock.now()
        val cards = sources.cards
        val record = fired.read()
        val result = dueRemindersOf(cards, now, record.keys)
        val settledRecord = settle(record, result.settled, now)
        if (settledRecord != record) fired.write(settledRecord)

        val upcoming = upcomingRemindersOf(cards, now, settledRecord.keys).take(maxScheduled)
        // A tarefa que virou reservada, feita ou cancelada se cala mesmo com uma das listas fora do ar: o que ela tinha
        // agendado, guardado ou mostrado sai, e o aparelho não a reagenda ao reiniciar.
        val silenced = cards.filter { endsReminders(it.actor, it.status) }.mapTo(hashSetOf()) { it.id }
        silence(silenced)
        replaceAlarms(upcoming, cancelMissing = sources.complete)
        saveSchedule(upcoming, keepSaved = !sources.complete, now, silenced)
        return result.due
    }

    /** Cancela os alarmes agendados das [taskIds] (a chave de um lembrete começa pelo id da tarefa) e tira o que já foi mostrado. */
    private suspend fun silence(taskIds: Set<String>) {
        if (taskIds.isEmpty()) return
        for (key in alarms.scheduledKeys()) if (taskIds.any { key.startsWith("$it:") }) alarms.cancel(key)
        attempt { notifier.dismissTasks(taskIds) }
    }

    /**
     * Reagenda o que a última releitura guardou, sem rede: o sistema apaga os alarmes quando o aparelho reinicia, e a
     * rede pode não estar de volta. O que venceu enquanto o aparelho esteve desligado segue a regra do alarme atrasado
     * ([fire]); o que ainda vem volta a ser agendado. Sem sessão, não faz nada.
     */
    suspend fun rescheduleFromSaved() {
        val due =
            mutex.withLock {
                if (!canUseLocalReminders()) return
                val now = clock.now()
                val (ahead, past) = schedule.read().partition { it.triggerAt.isAfter(now) }
                val exact = alarms.canScheduleExact()
                for (reminder in ahead) alarms.schedule(reminder, exact)
                past.filter { settleIfDue(it, now) }
            }
        for (reminder in due) attempt { notifier.show(reminder) }
    }

    /** O alarme de [reminder] chegou: vale se a tarefa ainda não começou e a hora passou há no máximo 1 h; nunca duas vezes. */
    suspend fun fire(reminder: Reminder) {
        val due =
            mutex.withLock {
                // Um alarme que sobrou de uma conta que saiu não mostra nada: a notificação seria de outra pessoa.
                val due = canUseLocalReminders() && settleIfDue(reminder, clock.now())
                alarms.cancel(reminder.key)
                due
            }
        if (due) attempt { notifier.show(reminder) }
    }

    /** A releitura de fundo ([BackgroundRefresh]): o processo pode ter acordado só por ela, e sem sessão não lê nada (`null`). */
    suspend fun refreshWhenSignedIn(): RefreshOutcome? = if (isSignedIn()) refresh() else null

    /** Sair da conta: nenhum alarme dela deve disparar, e o que o aparelho guardou (disparados, lidos, cronograma) não vale para a próxima. */
    suspend fun clear() {
        mutex.withLock {
            account++
            for (key in alarms.scheduledKeys()) alarms.cancel(key)
            fired.write(emptyMap())
            readKeys.write(emptyMap())
            schedule.write(emptyList())
        }
    }

    /** Relê agora, a cada [ticks] e a cada [changes] (uma tarefa mudou). Só termina quando cancelada. */
    suspend fun keepFresh(
        ticks: Flow<Unit> = every(REFRESH_INTERVAL),
        changes: Flow<Unit>,
    ) {
        refresh()
        merge(ticks, changes).collect { refresh() }
    }

    /** Relê enquanto há sessão; sessão ainda desconhecida ou ausente não lê nada. Para quando a tela sai de vista. */
    suspend fun keepFreshWhileSignedIn(
        session: Flow<SessionState>,
        changes: Flow<Unit>,
        ticks: Flow<Unit> = every(REFRESH_INTERVAL),
    ) {
        session
            .filter { it !is SessionState.Unknown }
            .map { it is SessionState.SignedIn }
            .distinctUntilChanged()
            .collectLatest { signedIn -> if (signedIn) keepFresh(ticks, changes) }
    }

    /**
     * Cancela os alarmes (e apaga o que o aparelho guardou) quando a sessão acaba. Roda enquanto o processo viver, não
     * só com a tela à vista: a sessão pode cair com o app parado, e o alarme de quem saiu não pode tocar.
     */
    suspend fun clearWhenSignedOut(session: Flow<SessionState>) {
        session
            .filter { it !is SessionState.Unknown }
            .map { it is SessionState.SignedIn }
            .distinctUntilChanged()
            .filter { !it }
            .collect { clear() }
    }

    /** Liga a releitura de fundo enquanto há sessão e a desliga quando ela acaba; roda enquanto o processo viver. */
    suspend fun keepBackgroundRefreshWithSession(
        session: Flow<SessionState>,
        background: BackgroundRefresh,
    ) {
        session
            .filter { it !is SessionState.Unknown }
            .map { it is SessionState.SignedIn }
            .distinctUntilChanged()
            .collect { signedIn -> if (signedIn) background.start() else background.stop() }
    }

    /** O processo pode ter acordado só pelo alarme: a sessão guardada é lida antes de decidir. */
    private suspend fun isSignedIn(): Boolean {
        if (session.state.value is SessionState.Unknown) session.restore()
        return session.state.value is SessionState.SignedIn
    }

    /**
     * Para alarmes já gravados no aparelho: se o Keystore falhar temporariamente com a tela bloqueada
     * ([SessionState.Unknown] e [SessionRepository.hasStoredSession]), ainda vale disparar e reagendar sem rede.
     */
    private suspend fun canUseLocalReminders(): Boolean {
        if (session.state.value is SessionState.Unknown) session.restore()
        return session.state.value is SessionState.SignedIn ||
            (session.state.value is SessionState.Unknown && session.hasStoredSession())
    }

    /** Marca [reminder] como tratado e diz se é para mostrá-lo: ainda vale e nunca foi mostrado. */
    private suspend fun settleIfDue(
        reminder: Reminder,
        now: Instant,
    ): Boolean {
        val record = fired.read()
        if (reminder.key in record) return false
        fired.write(settle(record, listOf(reminder), now))
        return isStillRelevant(reminder, now)
    }

    /**
     * Guarda o que foi agendado. Com uma das listas fora do ar ([keepSaved]), o que já estava guardado e ainda vem
     * continua valendo, como os alarmes que `replaceAlarms` não cancela.
     */
    private suspend fun saveSchedule(
        upcoming: List<Reminder>,
        keepSaved: Boolean,
        now: Instant,
        silenced: Set<String>,
    ) {
        val kept =
            if (keepSaved) {
                val current = upcoming.map { it.key }.toSet()
                schedule.read().filter { it.key !in current && it.taskId !in silenced && it.triggerAt.isAfter(now) }
            } else {
                emptyList()
            }
        schedule.write(upcoming + kept)
    }

    private suspend fun replaceAlarms(
        upcoming: List<Reminder>,
        cancelMissing: Boolean,
    ) {
        if (cancelMissing) {
            val wanted = upcoming.map { it.key }.toSet()
            for (key in alarms.scheduledKeys() - wanted) alarms.cancel(key)
        }
        val exact = alarms.canScheduleExact()
        for (reminder in upcoming) alarms.schedule(reminder, exact)
    }

    private fun settle(
        record: Map<String, Instant>,
        settled: List<Reminder>,
        now: Instant,
    ): Map<String, Instant> = if (settled.isEmpty()) record else pruneFired(record + settled.associate { it.key to it.anchor }, now)
}

/** Esquece as chaves de tarefas cujo instante de referência passou há mais de um dia. */
fun pruneFired(
    record: Map<String, Instant>,
    now: Instant,
): Map<String, Instant> = record.filterValues { !it.isBefore(now.minus(FIRED_RETENTION)) }

private fun every(interval: Duration): Flow<Unit> =
    flow {
        while (true) {
            delay(interval.toMillis())
            emit(Unit)
        }
    }
