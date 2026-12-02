package app.braid.mobile.data.reminder

import kotlinx.coroutines.flow.MutableStateFlow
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

        fun markShown(key: String) = shown.update { it + key }

        suspend fun awaitShown(
            key: String,
            timeoutMillis: Long,
        ): Boolean = withTimeoutOrNull(timeoutMillis) { shown.first { key in it } } != null
    }
