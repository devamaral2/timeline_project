package app.braid.mobile.domain.task

/** Como a tarefa agendada (ADR 0036) repete; [code] é o nome do contrato. */
enum class ScheduleMode(
    val code: String,
) {
    Once("once"),
    Repeat("repeat"),
    Cron("cron"),
}

/** De quanto em quanto tempo a repetição volta. */
enum class ScheduleFrequency(
    val code: String,
) {
    Hourly("hourly"),
    Daily("daily"),
    Weekly("weekly"),
    Monthly("monthly"),
}

/**
 * O agendamento da tarefa agendada (`Schedule` do contrato). Data e hora são de relógio no fuso [timeZone]; quem calcula
 * os instantes, a frase e o que falta é `domain/timeline/ScheduleRule.kt`.
 */
data class Schedule(
    val mode: ScheduleMode,
    /** `YYYY-MM-DD`: o dia da execução única, ou desde quando a repetição conta. */
    val date: String,
    /** `HH:MM`. Na repetição por hora, é com a data o ponto de onde as horas contam, atravessando os dias. */
    val time: String,
    val frequency: ScheduleFrequency,
    val interval: Int,
    /** Bit 0 = domingo. */
    val weekdays: Int,
    val monthDay: Int,
    /** Expressão cron de cinco campos: minuto, hora, dia, mês e dia da semana. */
    val expression: String,
    val timeZone: String,
)
