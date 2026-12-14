package app.braid.mobile.data.reminder

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withTimeoutOrNull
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

        private val silenced = MutableSharedFlow<Set<String>>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

        /** As tarefas cujo lembrete deixou de valer (virou reservada, feita ou cancelada): a tela cheia aberta delas se fecha. */
        val silencedTasks: SharedFlow<Set<String>> = silenced

        fun silence(taskIds: Set<String>) {
            silenced.tryEmit(taskIds)
        }

        fun markShown(key: String) = shown.update { it + key }

        suspend fun awaitShown(
            key: String,
            timeoutMillis: Long,
        ): Boolean = withTimeoutOrNull(timeoutMillis) { shown.first { key in it } } != null
    }
