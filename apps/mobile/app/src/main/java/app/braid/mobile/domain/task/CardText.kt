package app.braid.mobile.domain.task

import app.braid.mobile.domain.time.MINUTES_PER_HOUR
import app.braid.mobile.domain.time.WEEKDAYS_SHORT
import app.braid.mobile.domain.time.agoLabel
import app.braid.mobile.domain.time.hoursAndMinutes
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.domain.timeline.relativeDayLabel
import app.braid.mobile.domain.timeline.shiftDayKey
import app.braid.mobile.domain.timeline.shortDate
import app.braid.mobile.domain.timeline.zonedDayStart
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale

/*
 * Port de `apps/web/src/lib/tasks/card-text.ts`: os textos que a linha da lista
 * calcula do cartão e do instante atual. São funções puras, conferidas contra as
 * fixtures geradas pelas funções TS (`CardTextTest`).
 */

private const val MINUTE_MS = 60_000L

/** Status de pessoa que ainda pede ação: só Em aberto (a reservada nunca tem data). */
private val OPEN_HUMAN_STATUSES = setOf(TaskStatus.Todo)

/**
 * O quando da linha: "Hoje, 09:00", "Era ontem", "Sem data", "Prazo 30 nov", "na fila · há 3 min"... Com
 * [ruleInPlaceOfTime], a ocorrência que segue uma série mostra a regra dela no lugar do horário ("Todo dia, 18:00").
 */
fun cardWhenLabel(
    card: TaskCard,
    now: Instant,
    ruleInPlaceOfTime: Boolean = false,
): String {
    val recurrence = card.recurrence
    if (ruleInPlaceOfTime && recurrence != null && !recurrence.detached) return recurrenceRuleLabel(recurrence.rule)
    if (card.actor == TaskActor.Agent) return agentWhenLabel(card, now)
    if (card.longRunning) {
        return card.estimatedFinishAt?.let { "Prazo ${dayMonthLabel(dayKeyOf(it))}" } ?: "Sem data"
    }
    val startedAt = card.startedAt ?: return "Sem data"
    return dayWhenLabel(startedAt, card.status, now)
}

/** Atrasado: a fazer com o dia já passado, ou tarefa longa aberta com o prazo vencido. Tarefa de agente não atrasa. */
fun cardIsOverdue(
    card: TaskCard,
    now: Instant,
): Boolean {
    if (card.actor == TaskActor.Agent) return false
    val todayKey = dayKeyOf(now)
    if (card.longRunning) {
        val deadline = card.estimatedFinishAt ?: return false
        return card.status != null && card.status in OPEN_HUMAN_STATUSES && dayKeyOf(deadline) < todayKey
    }
    val startedAt = card.startedAt ?: return false
    return card.status == TaskStatus.Todo && dayKeyOf(startedAt) < todayKey
}

/** A duração, fim planejado menos início: "50 min", "1h30", "2h". Sem os dois instantes, na tarefa longa e no dia sem hora, não há. */
fun cardDurationLabel(card: TaskCard): String? {
    val startedAt = card.startedAt
    val finish = card.estimatedFinishAt
    if (card.longRunning || startedAt == null || finish == null) return null
    if (isDayStart(startedAt)) return null
    val minutes = Math.round((finish.toEpochMilli() - startedAt.toEpochMilli()).toDouble() / MINUTE_MS)
    if (minutes <= 0) return null
    if (minutes < MINUTES_PER_HOUR) return "$minutes min"
    val (hours, rest) = hoursAndMinutes(minutes.toInt())
    return if (rest != 0) "${hours}h${rest.toString().padStart(2, '0')}" else "${hours}h"
}

/** As tags que cabem na fileira de uma linha e quantas sobraram para o `+N`. */
data class RowTags(
    val visible: List<String>,
    val hidden: Int,
)

/** As [limit] primeiras tags e quantas sobraram (`visibleRowTags` do web): o `+N` conta o resto, a linha nunca quebra. */
fun visibleRowTags(
    tags: List<String>,
    limit: Int,
): RowTags {
    val visible = tags.take(limit.coerceAtLeast(0))
    return RowTags(visible, tags.size - visible.size)
}

/** "há 12 min", "há 2 h", "há 3 dias"; menos de um minuto, "agora". */
fun elapsedLabel(
    instant: Instant,
    now: Instant,
): String {
    val minutes = maxOf(0L, Math.floorDiv(now.toEpochMilli() - instant.toEpochMilli(), MINUTE_MS))
    return agoLabel(minutes, withDays = true)
}

private val PORTUGUESE_BRAZIL = Locale.forLanguageTag("pt-BR")

/** A regra da série em texto: "Todo dia, 18:00", "Seg, qua e sex, 18:30". */
fun recurrenceRuleLabel(rule: RecurrenceRule): String =
    "${ruleDaysLabel(rule)}, ${rule.timeOfDay}".replaceFirstChar { it.uppercase(PORTUGUESE_BRAZIL) }

private fun ruleDaysLabel(rule: RecurrenceRule): String {
    val every = rule.interval
    return when (rule.frequency) {
        RecurrenceFrequency.Daily -> if (every == 1) "todo dia" else "a cada $every dias"
        RecurrenceFrequency.Weekly -> {
            val days = weekdayList(rule.byWeekday ?: 0)
            if (every == 1) days else "a cada $every semanas, $days"
        }
        RecurrenceFrequency.Monthly -> {
            val day = rule.byMonthDay?.toString().orEmpty()
            if (every == 1) "todo dia $day" else "a cada $every meses, dia $day"
        }
        RecurrenceFrequency.Yearly -> "todo ano, ${rule.byMonthDay?.toString().orEmpty()}/${rule.byMonth?.toString().orEmpty()}"
    }
}

/** Os dias da máscara (bit 0 = domingo): "seg, qua e sex". */
private fun weekdayList(mask: Int): String {
    val names = WEEKDAYS_SHORT.filterIndexed { index, _ -> mask and (1 shl index) != 0 }
    if (names.size <= 1) return names.firstOrNull().orEmpty()
    return "${names.dropLast(1).joinToString(", ")} e ${names.last()}"
}

private fun agentWhenLabel(
    card: TaskCard,
    now: Instant,
): String {
    // A agendada diz em que estado do agendamento está; terminada de vez (falhou, cancelada), segue a regra comum.
    if (card.kind == TaskKind.Cron &&
        (isOpenAgentStatus(card.status) || card.status == TaskStatus.AwaitingActivation)
    ) {
        return scheduledTaskStatusName(card.status)
    }
    if (card.status == TaskStatus.Waiting) return "aguarda sua resposta"
    if (card.status == TaskStatus.AwaitingTranscription) return "aguarda a transcrição"
    val startedAt = card.startedAt
    if (card.status == TaskStatus.Queued) {
        return if (startedAt != null) "na fila · ${elapsedLabel(startedAt, now)}" else "na fila"
    }
    return if (startedAt != null) elapsedLabel(startedAt, now) else "Sem data"
}

private fun dayWhenLabel(
    startedAt: Instant,
    status: TaskStatus?,
    now: Instant,
): String {
    val dayKey = dayKeyOf(startedAt)
    val todayKey = dayKeyOf(now)
    if (status == TaskStatus.Todo && dayKey < todayKey) {
        return if (dayKey == shiftDayKey(todayKey, -1)) "Era ontem" else "Era ${dayMonthLabel(dayKey)}"
    }
    val isNearToday = dayKey in listOf(shiftDayKey(todayKey, -1), todayKey, shiftDayKey(todayKey, 1))
    val day = if (isNearToday) relativeDayLabel(dayKey, todayKey) else dayMonthLabel(dayKey)
    return if (isDayStart(startedAt)) day else "$day, ${formatTime(startedAt)}"
}

/** "30 nov": a data curta da timeline, em minúsculas. */
private fun dayMonthLabel(dayKey: String): String = shortDate(dayKey).lowercase()

/** O início à meia-noite local é o "dia sem hora": sem horário e sem duração. */
private fun isDayStart(instant: Instant): Boolean = instant == zonedDayStart(dayKeyOf(instant))

/*
 * O "quando" do card da tarefa (ADR 0047, prancha Cards): o tempo relativo e, depois, a data e a hora, como
 * "atrasada 1 dia 13/12, 18:00", "hoje 18:30", "em 1 dia 15/12, 09:00". Sem data, nada. A parte relativa vai à parte
 * porque a atrasada se pinta em `--destructive` e o resto não.
 */

/** O quando de uma linha: [relative] ("atrasada 1 dia", "hoje", "em 2 dias"; nulo quando não há) e [detail] ("13/12, 18:00"). */
data class RowWhen(
    val relative: String?,
    val detail: String?,
    val overdue: Boolean,
) {
    /** O texto inteiro, como o leitor de tela o anuncia. */
    val text: String get() = listOfNotNull(relative, detail).joinToString(" ")
}

private fun daysLabel(days: Long): String = if (days == 1L) "1 dia" else "$days dias"

/** "13/12": o dia e o mês, com dois dígitos, de uma chave `YYYY-MM-DD`. */
private fun slashDate(dayKey: String): String = "${dayKey.substring(8, 10)}/${dayKey.substring(5, 7)}"

/**
 * O quando da linha da lista de Tarefas. A tarefa longa conta pelo prazo ("prazo em 3 dias 14/12"); a que segue uma série,
 * com [ruleInPlaceOfTime], mostra a regra no lugar da data; sem data não há quando. O "atrasada" é só da em aberto
 * (`cardIsOverdue`); feita, cancelada e sem status com o dia passado mostram só a data.
 */
fun cardRowWhen(
    card: TaskCard,
    now: Instant,
    ruleInPlaceOfTime: Boolean = false,
): RowWhen? {
    val recurrence = card.recurrence
    if (ruleInPlaceOfTime && recurrence != null && !recurrence.detached) {
        return RowWhen(null, recurrenceRuleLabel(recurrence.rule), overdue = false)
    }
    val instant = (if (card.longRunning) card.estimatedFinishAt else card.startedAt) ?: return null
    val todayKey = dayKeyOf(now)
    val dayKey = dayKeyOf(instant)
    val diff = ChronoUnit.DAYS.between(LocalDate.parse(todayKey), LocalDate.parse(dayKey))
    val overdue = cardIsOverdue(card, now)
    val time = if (isDayStart(instant)) null else formatTime(instant)
    val relative =
        when {
            diff == 0L -> "hoje"
            diff > 0L -> "em ${daysLabel(diff)}"
            overdue -> "atrasada ${daysLabel(-diff)}"
            else -> null
        }
    // Hoje a data é a de hoje: só a hora completa o quando ("hoje 18:30").
    val detail = if (diff == 0L) time else listOfNotNull(slashDate(dayKey), time).joinToString(", ")
    return RowWhen(if (card.longRunning) relative?.let { "prazo $it" } ?: "prazo" else relative, detail, overdue)
}
