package app.braid.mobile.domain.reminder

import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/*
 * O que precisa estar ligado no aparelho para o lembrete sempre acender a tela, o ensaio que prova isso e o registro do
 * último lembrete que chegou. Só o Android tem a tela cheia do lembrete, então não há função TS de que isto seja port.
 */

/** Um ajuste do aparelho de que a tela cheia do lembrete depende. */
enum class ReminderGate { Notifications, Channel, FullScreen, Overlay, Battery, ExactAlarm, DoNotDisturb }

/** Cada ajuste como o aparelho está agora. */
data class ReminderDeviceState(
    val notificationsEnabled: Boolean,
    /** A categoria "Lembretes" ainda alerta: o usuário pode rebaixá-la, e o app não consegue subi-la de volta. */
    val channelAlerts: Boolean,
    val fullScreenAllowed: Boolean,
    /** Pode aparecer sobre outros apps, ou é o assistente do aparelho, que abre telas do mesmo jeito. */
    val overlayAllowed: Boolean,
    /** Isento da otimização de bateria e sem o uso em segundo plano restrito. */
    val batteryUnrestricted: Boolean,
    val exactAlarmsAllowed: Boolean,
    /** Verdadeiro quando o Não perturbe de agora cala até os alarmes. */
    val silencesAlarms: Boolean,
)

fun ReminderDeviceState.isOpen(gate: ReminderGate): Boolean =
    when (gate) {
        ReminderGate.Notifications -> notificationsEnabled
        ReminderGate.Channel -> channelAlerts
        ReminderGate.FullScreen -> fullScreenAllowed
        ReminderGate.Overlay -> overlayAllowed
        ReminderGate.Battery -> batteryUnrestricted
        ReminderGate.ExactAlarm -> exactAlarmsAllowed
        ReminderGate.DoNotDisturb -> !silencesAlarms
    }

/** Os ajustes que faltam, na ordem em que a tela os mostra. */
fun ReminderDeviceState.missingGates(): List<ReminderGate> = ReminderGate.entries.filterNot(::isOpen)

/** Como o último lembrete chegou: o que separa "o alarme não tocou" de "tocou e a tela não abriu". */
data class ReminderDelivery(
    val name: String,
    val triggerAt: Instant,
    val arrivedAt: Instant,
    /** A tela cheia apareceu com a tela acesa. */
    val opened: Boolean,
) {
    /** Quanto o alarme atrasou, em minutos inteiros. */
    val minutesLate: Long get() = Duration.between(triggerAt, arrivedAt).toMinutes().coerceAtLeast(0)
}

/** Quanto tempo o ensaio dá para bloquear o aparelho antes de o lembrete chegar. */
val TEST_DELAY: Duration = Duration.ofSeconds(15)

private const val TEST_KEY_PREFIX = "teste:"
private const val TEST_OFFSET_MINUTES = 30

/** O lembrete de ensaio: um alarme de verdade que não é de tarefa nenhuma. */
fun testReminder(now: Instant): Reminder {
    val triggerAt = now.plus(TEST_DELAY)
    return Reminder(
        key = "$TEST_KEY_PREFIX${triggerAt.toEpochMilli()}",
        kind = ReminderKind.Tracked,
        taskId = "",
        name = "Teste do lembrete",
        offsetMinutes = TEST_OFFSET_MINUTES,
        triggerAt = triggerAt,
        anchor = triggerAt.plus(Duration.ofMinutes(TEST_OFFSET_MINUTES.toLong())),
    )
}

/** O ensaio não passa pela sessão, pelos já disparados nem pela fonte: vai do alarme direto para a tela. */
val Reminder.isTest: Boolean get() = key.startsWith(TEST_KEY_PREFIX)

private val OTHER_DAY_FORMAT = DateTimeFormatter.ofPattern("dd/MM 'às' HH:mm")

/** "14:30" se for hoje, "01/12 às 14:30" noutro dia. */
private fun momentText(
    at: Instant,
    now: Instant,
    zone: ZoneId,
): String =
    if (at.atZone(zone).toLocalDate() == now.atZone(zone).toLocalDate()) {
        alertClock(at, zone)
    } else {
        OTHER_DAY_FORMAT.format(at.atZone(zone))
    }

/** "Próximo: 14:30 · Reunião"; sem nenhum agendado, diz isso. */
fun nextReminderText(
    next: Reminder?,
    now: Instant,
    zone: ZoneId,
): String = if (next == null) "Nenhum lembrete agendado." else "Próximo: ${momentText(next.triggerAt, now, zone)} · ${next.name}"

/** "Último: 14:00, chegou na hora e abriu a tela cheia"; `null` enquanto nenhum chegou. */
fun lastDeliveryText(
    last: ReminderDelivery?,
    now: Instant,
    zone: ZoneId,
): String? {
    if (last == null) return null
    val late = last.minutesLate
    val arrival =
        when (late) {
            0L -> "chegou na hora"
            1L -> "chegou 1 minuto atrasado"
            else -> "chegou $late minutos atrasado"
        }
    val screen = if (last.opened) "e abriu a tela cheia" else "e a tela cheia não abriu"
    return "Último: ${momentText(last.triggerAt, now, zone)}, $arrival $screen"
}
