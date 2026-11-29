package app.braid.mobile.ui.chat

import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.domain.timeline.shortDate
import java.time.Duration
import java.time.Instant

/** O silêncio mínimo, desde a fala anterior da pessoa, para a fala seguinte voltar a mostrar a hora. */
private val GAP = Duration.ofMinutes(10)

/**
 * A linha que vai em cima de cada fala da pessoa ("07:42 · você"), só nas falas que a merecem (`userMessageMeta` do web): a
 * primeira da conversa e a enviada 10 minutos ou mais depois da fala anterior da pessoa (a resposta do assistente não
 * conta). Se a anterior foi em outro dia, a linha leva a data curta ("21 nov, 07:30 · você"). Falas sem hora conhecida
 * ficam sem linha e não contam como anterior. O mapa vai do id da fala ao texto; falas sem linha não entram.
 */
internal fun userMessageMeta(messages: List<ChatMessage>): Map<String, String> {
    val meta = LinkedHashMap<String, String>()
    var previous: Instant? = null
    for (message in messages) {
        val at = (message as? ChatMessage.User)?.at ?: continue
        val before = previous
        val time = formatTime(at)
        if (before == null) {
            meta[message.id] = "$time · você"
        } else if (Duration.between(before, at) >= GAP) {
            val day = dayKeyOf(at)
            val date = if (day == dayKeyOf(before)) "" else "${shortDate(day).lowercase()}, "
            meta[message.id] = "$date$time · você"
        }
        previous = at
    }
    return meta
}
