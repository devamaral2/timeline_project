package app.braid.mobile.ui.externalwrite

import app.braid.mobile.domain.externalrepositories.RepositoryConfirmationException
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.externalwrite.ExternalWrite
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteFilter
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import app.braid.mobile.domain.externalwrite.ExternalWriteStaleException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** De quanto em quanto tempo se relê o pedido que está executando (o `POLL_MS` do cartão do web). */
const val EXTERNAL_WRITE_POLL_MS = 1_500L

/** O que um cartão mostra além do pedido: a resposta em voo, o que deu errado e o aviso do repositório. */
data class ExternalWriteCardState(
    val deciding: Boolean = false,
    val failed: Boolean = false,
    /** Falta confirmar o "sempre permitir" deste aviso. */
    val warning: RepositoryWarning? = null,
    /** O "sempre permitir" chegou depois de o pedido ter sido decidido em outro lugar. */
    val nothingAllowed: Boolean = false,
)

data class ExternalWritesState(
    val requests: List<ExternalWrite> = emptyList(),
    /** A leitura falhou e há quem espere o cartão aqui. */
    val failed: Boolean = false,
    val cards: Map<String, ExternalWriteCardState> = emptyMap(),
) {
    fun card(id: String): ExternalWriteCardState = cards[id] ?: ExternalWriteCardState()

    /** Nada para mostrar do que não se leu: o aviso de falha só vai no lugar dos cartões. */
    val loadFailed: Boolean get() = failed && requests.isEmpty()
}

/**
 * Os pedidos de aprovação de uma conversa ou de uma execução (o `useExternalWrites` do web): o que está executando é
 * relido até acabar, com a tela à vista, e [onSettled] avisa uma vez por execução quando todos os pedidos dela, que
 * estavam em aberto nesta tela, acabaram: é quando o worker abre o turno que continua a conversa.
 */
class ExternalWritesController(
    private val repository: ExternalWriteRepository,
    private val scope: CoroutineScope,
    visible: Boolean = true,
    private val onSettled: (runId: String) -> Unit = {},
) {
    private val mutableState = MutableStateFlow(ExternalWritesState())
    val state: StateFlow<ExternalWritesState> = mutableState.asStateFlow()

    private val visibility = MutableStateFlow(visible)
    private var filter: ExternalWriteFilter? = null
    private var expected = false
    private var refreshKey: String? = null
    private var polling: Job? = null
    private val waiting = mutableSetOf<String>()

    // Uma resposta não desfaz outra mais nova nem uma decisão: a que saiu antes dela traria o pedido como estava.
    private var sent = 0
    private var applied = 0

    fun setVisible(value: Boolean) {
        visibility.value = value
    }

    /**
     * Passa a mostrar os pedidos de [next] e os relê quando o filtro, a [key] ou o [expect] mudam. Sem filtro, nada se
     * mostra. [expect]: há quem espere a pessoa aqui, e só então a falha ao ler aparece.
     */
    fun show(
        next: ExternalWriteFilter?,
        key: String = "",
        expect: Boolean = false,
    ) {
        if (next == filter && key == refreshKey && expect == expected) return
        if (next != filter) {
            polling?.cancel()
            applied = ++sent
            mutableState.value = ExternalWritesState()
        }
        filter = next
        refreshKey = key
        expected = expect
        reload()
    }

    fun reload() {
        scope.launch { read() }
    }

    /** Outra conta: nada do que a anterior esperava é acompanhado. */
    fun forget() {
        waiting.clear()
        show(null)
    }

    fun decide(
        id: String,
        decision: ExternalWriteDecision,
    ) {
        if (mutableState.value.card(id).deciding) return
        val asked = filter ?: return
        card(id) { it.copy(deciding = true, failed = false) }
        scope.launch {
            try {
                val decided = repository.decide(id, decision)
                if (filter != asked) return@launch
                applied = ++sent
                card(id) { ExternalWriteCardState() }
                update { current -> current.copy(requests = current.requests.map { if (it.id == decided.id) decided else it }) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (confirmation: RepositoryConfirmationException) {
                if (filter == asked) card(id) { it.copy(deciding = false, warning = confirmation.warning, nothingAllowed = false) }
            } catch (_: ExternalWriteStaleException) {
                read()
                if (filter == asked) {
                    val allowing = decision == ExternalWriteDecision.Allow || decision == ExternalWriteDecision.AllowConfirmed
                    card(id) { ExternalWriteCardState(nothingAllowed = allowing) }
                }
            } catch (_: Exception) {
                if (filter == asked) card(id) { it.copy(deciding = false, failed = true) }
            }
        }
    }

    /** "Cancelar" no aviso do repositório: volta aos botões. */
    fun dismissWarning(id: String) = card(id) { it.copy(warning = null) }

    private suspend fun read() {
        val asked = filter ?: return
        val mine = ++sent
        val requests =
            try {
                repository.list(asked)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
        if (filter != asked || mine < applied) return
        // Sem ninguém esperando, o que já se tinha fica, e a próxima mudança lê de novo.
        if (requests == null && !expected) return
        applied = mine
        update { it.copy(requests = requests ?: it.requests, failed = requests == null) }
    }

    private fun card(
        id: String,
        change: (ExternalWriteCardState) -> ExternalWriteCardState,
    ) {
        mutableState.value = mutableState.value.let { it.copy(cards = it.cards + (id to change(it.card(id)))) }
    }

    private fun update(change: (ExternalWritesState) -> ExternalWritesState) {
        mutableState.value = change(mutableState.value)
        settle()
        poll()
    }

    private fun settle() {
        val requests = mutableState.value.requests
        for (request in requests) if (request.status.open) waiting += request.runId
        for (runId in waiting.toList()) {
            val mine = requests.filter { it.runId == runId }
            if (mine.isEmpty() || mine.any { it.status.open }) continue
            waiting -= runId
            onSettled(runId)
        }
    }

    private fun running(): Boolean = mutableState.value.requests.any { it.status.running }

    private fun poll() {
        if (!running() || polling?.isActive == true) return
        polling =
            scope.launch {
                while (running()) {
                    delay(EXTERNAL_WRITE_POLL_MS)
                    visibility.first { it }
                    read()
                }
            }
    }
}
