package app.braid.mobile.ui.externalwrite

import app.braid.mobile.domain.externalwrite.ExternalWrite
import app.braid.mobile.domain.externalwrite.ExternalWriteFilter
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import app.braid.mobile.domain.externalwrite.waitingBy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Os pedidos que esperam a pessoa, contados por [key] (a thread ou a execução), para as listas dizerem onde há um, também na
 * que já terminou. A falha deixa a contagem como estava: a lista não depende dela.
 */
class PendingApprovals(
    private val repository: ExternalWriteRepository,
    private val scope: CoroutineScope,
    private val key: (ExternalWrite) -> String,
    private val onRead: (Map<String, Int>) -> Unit,
) {
    private var readFor: String? = null
    private var sent = 0

    /** Lê os pedidos; [listKey] diz para que estado da lista. */
    fun read(listKey: String) {
        readFor = listKey
        val generation = ++sent
        scope.launch {
            try {
                val waiting = repository.list(ExternalWriteFilter.Pending).waitingBy(key)
                if (generation == sent) onRead(waiting)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // A próxima releitura da lista tenta de novo.
                if (generation == sent) readFor = null
            }
        }
    }

    /** A releitura silenciosa só os lê de novo quando a lista mudou. */
    fun readIfChanged(listKey: String) {
        if (listKey != readFor) read(listKey)
    }
}
