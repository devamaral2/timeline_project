package app.braid.mobile.data.reminder

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Quais lembretes a tela cheia já mostrou neste processo. O Android não diz a quem pediu se uma tela abriu (um pedido
 * barrado não falha), então a própria tela avisa, e o notificador sabe se precisa tentar de outro jeito.
 */
@Singleton
class ReminderAlertPresence
    @Inject
    constructor() {
        private val shown = MutableStateFlow<Set<String>>(emptySet())

        private val sequence = AtomicLong()

        /** Em que ponto da [sequence] cada entrega começou (`show` do lembrete); a chave é a do lembrete. */
        private val started = ConcurrentHashMap<String, Long>()

        private val silenced = MutableStateFlow<Map<String, Long>>(emptyMap())

        /**
         * Em que ponto da [sequence] a tarefa deixou de ter lembrete (virou reservada, feita ou cancelada). É um estado, não um
         * aviso: a tela cheia que abre depois da dispensa o lê ao assinar e não mostra o lembrete que já morreu.
         */
        val silencedTasks: StateFlow<Map<String, Long>> = silenced

        /** Uma entrega nova do lembrete [key] começa: só uma dispensa posterior a este ponto a cala, nunca uma anterior. */
        fun beginDelivery(key: String) {
            started[key] = sequence.incrementAndGet()
        }

        /**
         * O Android refez a tela cheia do lembrete [key] num processo novo (o anterior morreu): esta presença não viu a entrega
         * começar. A entrega passa a valer desde o início do processo, então uma dispensa registrada daqui em diante a fecha. Não
         * é uma entrega nova: não sobe a [sequence] e não mexe numa entrega que o processo já conhecia, e uma entrega nova
         * (`beginDelivery`) continua imune às dispensas anteriores a ela.
         */
        fun adoptRestored(key: String) {
            started.putIfAbsent(key, 0L)
        }

        fun silence(taskIds: Set<String>) {
            if (taskIds.isEmpty()) return
            val at = sequence.incrementAndGet()
            silenced.update { current -> current + taskIds.associateWith { at } }
        }

        /**
         * Verdadeiro quando a tarefa do lembrete [key] foi dispensada depois de a entrega dele começar. Uma tarefa reaberta ou um
         * lembrete novo começam outra entrega depois da dispensa e não ficam calados; sem entrega conhecida (nem registrada por
         * [beginDelivery], nem readotada por [adoptRestored]), não há dispensa a respeitar.
         */
        fun isSilenced(
            key: String,
            taskId: String,
        ): Boolean {
            val begun = started[key] ?: return false
            val dismissedAt = silenced.value[taskId] ?: return false
            return dismissedAt > begun
        }

        fun markShown(key: String) = shown.update { it + key }

        suspend fun awaitShown(
            key: String,
            timeoutMillis: Long,
        ): Boolean = withTimeoutOrNull(timeoutMillis) { shown.first { key in it } } != null
    }
