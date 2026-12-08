package app.braid.mobile.domain.timeline

import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduleFrequency
import app.braid.mobile.domain.task.ScheduleMode
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset

/*
 * Port de `packages/timeline/src/schedule.ts` (ADR 0036): o que falta preencher no agendamento, a frase que o descreve e
 * os próximos instantes. Dia e hora são de relógio no fuso do agendamento, e não no da agenda. Conferido contra as
 * fixtures geradas pelas funções TS (`ScheduleRuleTest`).
 */

private val WEEKDAY_NAMES = listOf("dom", "seg", "ter", "qua", "qui", "sex", "sáb")
private const val WORKDAYS = 0b0111110
private const val EVERY_WEEKDAY = 0b1111111

/** Quatro anos e pouco: mais que o maior intervalo da execução por hora, por dia e por semana. */
private const val SEARCH_DAYS = 1500

/**
 * A repetição mensal e a expressão podem passar muitos anos sem um dia que case (29 ou 31 em meses que não os têm, 29 de
 * fevereiro): quarenta cobrem o pior caso, e os meses que não podem casar são pulados.
 */
private const val MONTHS_SEARCH_DAYS = 40 * 366
private const val SECOND_MS = 1000L

/** O menor intervalo entre duas execuções. */
private const val MIN_GAP_MINUTES = 15
private const val DAY_MINUTES = 24 * 60

/** O agendamento com que o formulário abre: todo dia às 07:00, no fuso [timeZone]. */
fun defaultSchedule(
    now: Instant,
    timeZone: String,
): Schedule {
    val today = now.atZone(zoneOf(timeZone) ?: ZoneOffset.UTC).toLocalDate()
    return Schedule(
        mode = ScheduleMode.Repeat,
        date = today.toString(),
        time = "07:00",
        frequency = ScheduleFrequency.Daily,
        interval = 1,
        weekdays = WORKDAYS,
        monthDay = today.dayOfMonth,
        expression = "0 7 * * 1-5",
        timeZone = timeZone,
    )
}

private class CronFields(
    val minutes: List<Int>,
    val hours: List<Int>,
    val days: List<Int>,
    val months: List<Int>,
    val weekdays: List<Int>,
    val anyDay: Boolean,
    val anyWeekday: Boolean,
)

// `[0-9]` e não `\d`: no Android o `\d` aceita dígitos de outras escritas, e o do JavaScript não.
private val CRON_PART = Regex("""^(?:(\*)|([0-9]+)(?:-([0-9]+))?)(?:/([0-9]+))?$""")
private val SPACES = Regex("""[\s\p{Z}\x{FEFF}]+""")
private val CLOCK = Regex("""^([01][0-9]|2[0-3]):[0-5][0-9]$""")
private val DAY_KEY = Regex("""^[0-9]{4}-[0-9]{2}-[0-9]{2}$""")

/** Um campo cron: `*`, número, intervalo `a-b`, passo `/n` e listas com vírgula. `null` quando não vale. */
private fun cronField(
    field: String,
    min: Int,
    max: Int,
): List<Int>? {
    val values = sortedSetOf<Int>()
    for (part in field.split(",")) {
        val match = CRON_PART.matchEntire(part) ?: return null
        val (star, first, last, step) = match.destructured
        val from = if (star.isNotEmpty()) min.toLong() else first.toLongOrNull() ?: return null
        // "5/10" vai de 5 até o fim do campo; "5" é só o 5.
        val to =
            when {
                star.isNotEmpty() -> max.toLong()
                last.isNotEmpty() -> last.toLongOrNull() ?: return null
                step.isNotEmpty() -> max.toLong()
                else -> from
            }
        val every = if (step.isEmpty()) 1L else step.toLongOrNull() ?: return null
        if (from < min || to > max || from > to || every < 1) return null
        var value = from
        while (value <= to) {
            values += value.toInt()
            // Um passo enorme não pode dar a volta no número.
            value += minOf(every, max + 1L)
        }
    }
    return values.toList()
}

private fun parseCron(expression: String): CronFields? {
    val fields = expression.split(SPACES).filter { it.isNotEmpty() }
    if (fields.size != 5) return null
    val (minute, hour, day, month, weekday) = fields
    val minutes = cronField(minute, 0, 59) ?: return null
    val hours = cronField(hour, 0, 23) ?: return null
    val days = cronField(day, 1, 31) ?: return null
    val months = cronField(month, 1, 12) ?: return null
    val weekdays = cronField(weekday, 0, 7) ?: return null
    return CronFields(
        minutes = minutes,
        hours = hours,
        days = days,
        months = months,
        // 0 e 7 são domingo.
        weekdays = weekdays.map { it % DAYS_IN_WEEK },
        anyDay = day.startsWith("*"),
        anyWeekday = weekday.startsWith("*"),
    )
}

private fun zoneOf(timeZone: String): ZoneId? = runCatching { ZoneId.of(timeZone) }.getOrNull()

/** `YYYY-MM-DD` de um dia que existe no calendário (30 de fevereiro não existe). */
private fun isDayKey(value: String): Boolean = DAY_KEY.matches(value) && runCatching { LocalDate.parse(value) }.isSuccess

private val ScheduleFrequency.mostInterval: Pair<Int, String>
    get() =
        when (this) {
            ScheduleFrequency.Hourly -> 23 to "horas"
            ScheduleFrequency.Daily -> 365 to "dias"
            ScheduleFrequency.Weekly -> 52 to "semanas"
            ScheduleFrequency.Monthly -> 36 to "meses"
        }

/** O que impede o agendamento de valer, na frase que a tela mostra; `null` quando vale. */
fun scheduleError(schedule: Schedule): String? {
    if (zoneOf(schedule.timeZone) == null) return "Fuso horário inválido."
    if (schedule.mode == ScheduleMode.Cron) {
        return if (parseCron(schedule.expression) != null) null else "Use cinco campos: minuto, hora, dia, mês e dia da semana."
    }
    if (!CLOCK.matches(schedule.time)) return "Informe a hora."
    if (!isDayKey(schedule.date)) return "Informe a data."
    if (schedule.mode == ScheduleMode.Once) return null
    if (schedule.interval < 1) return "O intervalo começa em 1."
    // Com estes tetos a vez seguinte cabe no alcance da busca (`SEARCH_DAYS`, `MONTHS_SEARCH_DAYS`).
    val (most, unit) = schedule.frequency.mostInterval
    if (schedule.interval > most) return "Use até $most $unit."
    if (schedule.frequency == ScheduleFrequency.Weekly && schedule.weekdays and EVERY_WEEKDAY == 0) return "Escolha um dia da semana."
    if (schedule.frequency == ScheduleFrequency.Monthly && schedule.monthDay !in 1..31) return "O dia vai de 1 a 31."
    return null
}

/** A regra em uma linha: "Todo dia · 07:00", "Dias úteis · 07:00", "cron 0 7 * * 1-5". */
fun scheduleLabel(schedule: Schedule): String {
    val interval = schedule.interval
    val time = schedule.time
    return when {
        schedule.mode == ScheduleMode.Cron -> "cron ${schedule.expression.trim()}"
        schedule.mode == ScheduleMode.Once -> {
            val day = if (isDayKey(schedule.date)) shortDate(schedule.date).lowercase() else schedule.date
            "Uma vez, $day · $time"
        }
        schedule.frequency == ScheduleFrequency.Hourly -> if (interval == 1) "A cada hora" else "A cada $interval horas"
        schedule.frequency == ScheduleFrequency.Daily -> if (interval == 1) "Todo dia · $time" else "A cada $interval dias · $time"
        schedule.frequency == ScheduleFrequency.Monthly -> {
            val every = if (interval == 1) "cada mês" else "cada $interval meses"
            "Dia ${schedule.monthDay} de $every · $time"
        }
        else -> {
            val days =
                if (schedule.weekdays == WORKDAYS) {
                    "Dias úteis"
                } else {
                    WEEKDAY_NAMES.filterIndexed { bit, _ -> schedule.weekdays and (1 shl bit) != 0 }.joinToString(", ")
                }
            val label = if (interval == 1) days else "A cada $interval semanas, ${days.lowercase()}"
            "${label.replaceFirstChar { it.uppercase() }} · $time"
        }
    }
}

private fun monthNumberOf(dayKey: String): Int = dayKey.substring(0, 4).toInt() * 12 + dayKey.substring(5, 7).toInt() - 1

private fun dayMatches(
    schedule: Schedule,
    cron: CronFields?,
    dayKey: String,
): Boolean {
    val dayOfMonth = dayKey.substring(8).toInt()
    val weekday = weekdayIndexOf(dayKey)
    if (cron != null) {
        if (dayKey.substring(5, 7).toInt() !in cron.months) return false
        val inDays = dayOfMonth in cron.days
        val inWeekdays = weekday in cron.weekdays
        // A regra do cron: com os dois campos restritos, basta um deles.
        return if (!cron.anyDay && !cron.anyWeekday) inDays || inWeekdays else inDays && inWeekdays
    }
    if (schedule.mode == ScheduleMode.Once) return dayKey == schedule.date
    val elapsed = daysBetween(schedule.date, dayKey)
    if (elapsed < 0) return false
    return when (schedule.frequency) {
        // Com intervalo de até 23 horas, todo dia a partir da data tem ao menos uma vez (`timesOfDay`).
        ScheduleFrequency.Hourly -> true
        ScheduleFrequency.Daily -> elapsed % schedule.interval == 0
        ScheduleFrequency.Weekly -> {
            // As semanas contam de domingo a sábado, a partir da semana da data.
            val weeks = (elapsed + weekdayIndexOf(schedule.date)) / DAYS_IN_WEEK
            schedule.weekdays and (1 shl weekday) != 0 && weeks % schedule.interval == 0
        }
        ScheduleFrequency.Monthly ->
            dayOfMonth == schedule.monthDay && (monthNumberOf(dayKey) - monthNumberOf(schedule.date)) % schedule.interval == 0
    }
}

/** Se algum dia do mês de [day] pode casar, na expressão ou na repetição mensal. */
private fun monthMatches(
    schedule: Schedule,
    cron: CronFields?,
    day: LocalDate,
): Boolean =
    if (cron != null) {
        day.monthValue in cron.months
    } else {
        (monthNumberOf(day.toString()) - monthNumberOf(schedule.date)) % schedule.interval == 0
    }

/** As horas de relógio da expressão, as mesmas em qualquer dia que casa. */
private fun cronTimes(cron: CronFields): List<LocalTime> = cron.hours.flatMap { hour -> cron.minutes.map { LocalTime.of(hour, it) } }

/**
 * As horas de relógio de um dia que casa, nos modos de campos. Na repetição por hora elas contam sem parar a partir da
 * data e da hora do agendamento, atravessando os dias: de 5 em 5 horas, depois das 22:00 vêm as 03:00.
 */
private fun timesOfDay(
    schedule: Schedule,
    dayKey: String,
): List<LocalTime> {
    val time = LocalTime.parse(schedule.time)
    if (schedule.mode != ScheduleMode.Repeat || schedule.frequency != ScheduleFrequency.Hourly) return listOf(time)
    // Quantas horas de relógio já se passaram da âncora à meia-noite deste dia; negativo só no dia da própria data.
    val atMidnight = daysBetween(schedule.date, dayKey) * 24 - time.hour
    val first = if (atMidnight <= 0) -atMidnight else (schedule.interval - atMidnight % schedule.interval) % schedule.interval
    return (first until 24 step schedule.interval).map { LocalTime.of(it, time.minute) }
}

/** Quanto o relógio do fuso está à frente do UTC naquele instante, em milissegundos. */
private fun offsetAt(
    instant: Long,
    zone: ZoneId,
): Long = zone.rules.getOffset(Instant.ofEpochMilli(instant)).totalSeconds * SECOND_MS

/**
 * Os instantes das horas de relógio de um dia, em ordem e sem repetidos. Na virada do horário de verão, a hora que o
 * relógio pula vale logo depois do salto (02:30 vira 03:30), e a hora que ele repete vale só na primeira passagem.
 */
private fun instantsOfDay(
    day: LocalDate,
    times: List<LocalTime>,
    zone: ZoneId,
): List<Long> {
    val midnight = day.atStartOfDay(ZoneOffset.UTC).toInstant()
    val before = offsetAt(midnight.minusSeconds(86_400).toEpochMilli(), zone)
    val after = offsetAt(midnight.plusSeconds(2 * 86_400).toEpochMilli(), zone)
    return times
        .map { time ->
            val wallClock = LocalDateTime.of(day, time).toInstant(ZoneOffset.UTC).toEpochMilli()
            // Sem virada por perto, um fuso só; é a conta mais barata, para uma expressão de minuto em minuto.
            if (before == after) {
                wallClock - before
            } else {
                listOf(wallClock - before, wallClock - after)
                    .filter { it + offsetAt(it, zone) == wallClock }
                    .minOrNull() ?: (wallClock - before)
            }
        }.distinct()
        .sorted()
}

/**
 * Se a expressão roda duas vezes com menos de [MIN_GAP_MINUTES] entre elas. Os modos de campos repetem de hora em hora no
 * mínimo, então só o cron precisa da conta: dentro do dia, e da última hora de um dia para a primeira do seguinte quando
 * há dois dias seguidos na regra (procurados em quatro anos, com um bissexto).
 */
private fun runsTooClose(
    schedule: Schedule,
    cron: CronFields,
): Boolean {
    val minutes = cronTimes(cron).map { it.hour * 60 + it.minute }
    if (minutes.zipWithNext().any { (earlier, later) -> later - earlier < MIN_GAP_MINUTES }) return true
    if (minutes.first() + DAY_MINUTES - minutes.last() >= MIN_GAP_MINUTES) return false
    val start = LocalDate.of(2028, 1, 1)
    var matchedEve = false
    for (offset in 0..SEARCH_DAYS) {
        val matches = dayMatches(schedule, cron, start.plusDays(offset.toLong()).toString())
        if (matches && matchedEve) return true
        matchedEve = matches
    }
    return false
}

/**
 * O que impede o agendamento de ser salvo em [now], na frase que a tela mostra e a API devolve: o que [scheduleError] diz,
 * execuções mais próximas que o mínimo, ou nenhuma vez pela frente. `null` quando dá para salvar.
 */
fun scheduleProblem(
    schedule: Schedule,
    now: Instant,
): String? {
    scheduleError(schedule)?.let { return it }
    val cron = if (schedule.mode == ScheduleMode.Cron) parseCron(schedule.expression) else null
    if (cron != null && runsTooClose(schedule, cron)) return "Deixe pelo menos $MIN_GAP_MINUTES minutos entre uma execução e outra."
    if (nextRuns(schedule, now, 1).isNotEmpty()) return null
    return if (schedule.mode == ScheduleMode.Once) "Esse horário já passou." else "Esse agendamento nunca vai rodar."
}

/** As próximas [count] execuções depois de [from]. Vazio quando o agendamento não vale ou já passou. */
fun nextRuns(
    schedule: Schedule,
    from: Instant,
    count: Int,
): List<Instant> {
    if (scheduleError(schedule) != null) return emptyList()
    val zone = checkNotNull(zoneOf(schedule.timeZone))
    val cron = if (schedule.mode == ScheduleMode.Cron) parseCron(schedule.expression) else null
    val expressionTimes = cron?.let(::cronTimes)
    // A véspera entra porque uma hora pulada no fim de um dia cai no seguinte.
    val eve = from.atZone(zone).toLocalDate().minusDays(1)
    // A regra não vale antes da data dela, e a execução única pode estar a anos daqui.
    val date = if (cron == null) LocalDate.parse(schedule.date) else eve
    val first = maxOf(date, eve)
    val runs = mutableListOf<Instant>()
    val byMonth = cron != null || (schedule.mode == ScheduleMode.Repeat && schedule.frequency == ScheduleFrequency.Monthly)
    val end = first.plusDays((if (byMonth) MONTHS_SEARCH_DAYS else SEARCH_DAYS).toLong())
    var next = first
    while (next < end && runs.size < count) {
        val day = next
        val month = !byMonth || monthMatches(schedule, cron, day)
        next = if (month) day.plusDays(1) else day.withDayOfMonth(1).plusMonths(1)
        if (!month || !dayMatches(schedule, cron, day.toString())) continue
        for (instant in instantsOfDay(day, expressionTimes ?: timesOfDay(schedule, day.toString()), zone)) {
            if (instant > from.toEpochMilli() && runs.size < count) runs += Instant.ofEpochMilli(instant)
        }
    }
    return runs
}
