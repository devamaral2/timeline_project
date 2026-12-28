package app.braid.mobile.ui.connections

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.connections.Connection
import app.braid.mobile.domain.connections.ConnectionKeyMissingException
import app.braid.mobile.domain.connections.ConnectionStart
import app.braid.mobile.domain.connections.ConnectionsRepository
import app.braid.mobile.domain.connections.ServiceKeyField
import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.providers.COMPOSIO_SERVICE
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.keyOwner
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Espera depois da última tecla antes de buscar no catálogo; a mesma pausa do web. */
const val CONNECTIONS_SEARCH_DELAY_MILLIS = 300L

internal const val CONNECTIONS_FAILURE = "Não foi possível falar com o servidor. Tente novamente."
internal const val CONNECTIONS_START_FAILURE = "Não foi possível abrir a conexão. Tente novamente."
internal const val CONNECTIONS_DISCONNECT_FAILURE = "Não foi possível desconectar. Tente novamente."

/** Onde a leitura das contas está: o web chama de `LoadState`. */
enum class ConnectionsPhase { Loading, Ready, Unconfigured, Failed }

/** O aviso no topo da lista: o que deu certo (`ok`) ou o que falhou. */
data class ConnectionsNotice(
    val text: String,
    val ok: Boolean,
)

@Immutable
data class ConnectionsUiState(
    val phase: ConnectionsPhase = ConnectionsPhase.Loading,
    val connections: List<Connection> = emptyList(),
    /** O texto do campo de busca do catálogo. */
    val query: String = "",
    /** O catálogo da última busca; `null` até a primeira resposta. */
    val toolkits: List<Toolkit>? = null,
    val searchFailed: Boolean = false,
    /** O que está em andamento: o slug do serviço que abre o link ou o id da conta que desconecta. Trava os outros botões. */
    val busy: String? = null,
    /** A conta cujo "Desconectar" já virou "Confirmar". */
    val confirming: String? = null,
    val notice: ConnectionsNotice? = null,
    /** O serviço sem login cuja chave o diálogo está pedindo. */
    val asking: AskedServiceKey? = null,
    /** Uma releitura pedida pelo puxar. */
    val refreshing: Boolean = false,
) {
    /** Os serviços que já têm conta: o botão deles diz "Outra conta". */
    val connectedSlugs: Set<String> = connections.mapTo(HashSet()) { it.toolkit.slug }
}

/**
 * A tela "Conexões" (Configurações > Conexões): as contas ligadas no Composio e o catálogo para ligar outras, como a do
 * web. Conectar pede o Connect Link e o entrega em [links], para a tela abri-lo fora do app; o app não manda `callbackUrl`,
 * então ao voltar ao primeiro plano a tela chama [onResume] e as contas são lidas de novo. Num serviço sem login, conectar
 * abre no app o diálogo que pede a chave dele. Desconectar pede confirmação no próprio botão.
 */
@HiltViewModel
class ConnectionsViewModel
    @Inject
    constructor(
        private val connections: ConnectionsRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ConnectionsUiState())
        val state: StateFlow<ConnectionsUiState> = mutableState.asStateFlow()

        private val mutableLinks = Channel<String>(Channel.BUFFERED)

        /** Os endereços do Composio a abrir fora do app, um por "Conectar" ou "Reconectar" que deu certo. */
        val links: Flow<String> = mutableLinks.receiveAsFlow()

        private var searchJob: Job? = null
        private var away = false

        /**
         * Sobe a cada mutação que deu certo (desconectar, ligar com chave). Uma leitura que começou antes dela pode chegar depois e trazer
         * a conta que acabou de sair; ela só escreve se ainda está na geração em que começou.
         */
        private var generation = 0

        init {
            load()
        }

        /** Puxar para recarregar. */
        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            load()
        }

        /** O Composio aceitou a chave colada nesta tela: as contas e o catálogo aparecem sem outro toque. */
        fun keyReady() {
            mutableState.update { it.copy(notice = null) }
            load()
        }

        /** A chave em uso mudou: o projeto do Composio pode ser outro, com outras contas e outro catálogo. */
        fun keyChanged() {
            load()
            if (mutableState.value.phase == ConnectionsPhase.Ready) search(debounce = false)
        }

        /** Sem a chave, as contas e o catálogo do projeto dela saem da tela, que volta a pedir uma. */
        fun keyRemoved() {
            generation++
            searchJob?.cancel()
            mutableState.value =
                ConnectionsUiState(
                    phase = ConnectionsPhase.Unconfigured,
                    notice = ConnectionsNotice(ProvidersTexts.removed(keyOwner(COMPOSIO_SERVICE, "")), ok = true),
                )
        }

        /** A tela saiu do primeiro plano (o Composio abriu por cima): ao voltar, as contas são lidas de novo. */
        fun onPause() {
            away = true
        }

        fun onResume() {
            if (!away) return
            away = false
            load()
        }

        private fun load() {
            val started = generation
            viewModelScope.launch {
                try {
                    val overview = connections.list()
                    if (started != generation) {
                        // Uma mutação deu certo enquanto esta leitura rodava: o que ela trouxe pode estar velho.
                        mutableState.update { it.copy(refreshing = false) }
                        return@launch
                    }
                    val before = mutableState.value
                    mutableState.update {
                        it.copy(
                            phase = if (overview.configured) ConnectionsPhase.Ready else ConnectionsPhase.Unconfigured,
                            connections = overview.connections,
                            refreshing = false,
                        )
                    }
                    // O catálogo só existe com o Composio configurado; a primeira vez que a tela fica pronta ela o busca,
                    // e uma busca que falhou antes é tentada de novo a cada leitura que dá certo.
                    if (overview.configured && (before.phase != ConnectionsPhase.Ready || before.searchFailed)) {
                        search(debounce = false)
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    if (started != generation) {
                        mutableState.update { it.copy(refreshing = false) }
                        return@launch
                    }
                    mutableState.update {
                        it.copy(
                            phase = if (it.phase == ConnectionsPhase.Ready) it.phase else ConnectionsPhase.Failed,
                            notice = ConnectionsNotice(CONNECTIONS_FAILURE, ok = false),
                            refreshing = false,
                        )
                    }
                }
            }
        }

        /** O campo de busca mudou: o texto aparece na hora e o catálogo é buscado 300 ms depois da última tecla. */
        fun setQuery(text: String) {
            mutableState.update { it.copy(query = text, confirming = null) }
            if (mutableState.value.phase == ConnectionsPhase.Ready) {
                search(debounce = text.isNotEmpty())
            }
        }

        private fun search(debounce: Boolean) {
            searchJob?.cancel()
            searchJob =
                viewModelScope.launch {
                    if (debounce) delay(CONNECTIONS_SEARCH_DELAY_MILLIS)
                    try {
                        val found = connections.searchToolkits(mutableState.value.query.trim())
                        mutableState.update { it.copy(toolkits = found, searchFailed = false) }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: ConnectionKeyMissingException) {
                        // A chave deixou de valer depois da leitura das contas: a releitura mostra o que falta.
                        load()
                    } catch (_: Exception) {
                        mutableState.update { it.copy(searchFailed = true) }
                    }
                }
        }

        /** "Conectar", "Outra conta" ou "Reconectar": entrega o Connect Link em [links] ou, sem login no serviço, pede a chave dele. */
        fun connect(toolkit: Toolkit) {
            if (mutableState.value.busy != null) return
            mutableState.update { it.copy(busy = toolkit.slug, notice = null, confirming = null) }
            viewModelScope.launch {
                try {
                    when (val next = connections.start(toolkit.slug)) {
                        is ConnectionStart.AskKey -> mutableState.update { it.copy(asking = AskedServiceKey(toolkit, next.form)) }
                        is ConnectionStart.Login -> {
                            val targetUrl = safeHttpUrl(next.url)
                            if (targetUrl != null) {
                                mutableLinks.send(targetUrl)
                            } else {
                                mutableState.update { it.copy(notice = ConnectionsNotice(CONNECTIONS_START_FAILURE, ok = false)) }
                            }
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    if (failure is ConnectionKeyMissingException) load()
                    mutableState.update { it.copy(notice = ConnectionsNotice(CONNECTIONS_START_FAILURE, ok = false)) }
                } finally {
                    mutableState.update { it.copy(busy = null) }
                }
            }
        }

        fun typeKey(
            field: ServiceKeyField,
            value: String,
        ) = updateDraft { it.typed(field, value) }

        /** "Cancelar" e o voltar fecham o diálogo e esquecem o que foi digitado; enquanto salva, ele espera a resposta. */
        fun dismissKey() {
            mutableState.update { if (it.asking?.draft?.saving == true) it else it.copy(asking = null) }
        }

        /** "Salvar no Composio": a conta nova aparece na lista. */
        fun saveKey() {
            val asked = mutableState.value.asking ?: return
            if (!asked.draft.canSave(asked.form)) return
            updateDraft { it.copy(saving = true, problem = null) }
            viewModelScope.launch {
                when (val outcome = connections.sendServiceKey(asked.service.slug, asked.draft.credentials(asked.form))) {
                    ServiceKeyOutcome.Saved -> {
                        generation++
                        mutableState.update {
                            it.copy(asking = null, notice = ConnectionsNotice(ServiceKeyTexts.saved(asked.service.name), ok = true))
                        }
                        load()
                    }
                    ServiceKeyOutcome.ComposioKeyMissing -> {
                        mutableState.update { it.copy(asking = null) }
                        load()
                    }
                    is ServiceKeyOutcome.Problem -> updateDraft { it.copy(saving = false, problem = outcome.text) }
                }
            }
        }

        private fun updateDraft(change: (ServiceKeyDraft) -> ServiceKeyDraft) {
            mutableState.update { state -> state.copy(asking = state.asking?.let { it.copy(draft = change(it.draft)) }) }
        }

        /** O primeiro toque pede a confirmação no próprio botão; o segundo desconecta e tira a linha. */
        fun disconnect(connection: Connection) {
            val current = mutableState.value
            if (current.busy != null) return
            if (current.confirming != connection.id) {
                mutableState.update { it.copy(confirming = connection.id) }
                return
            }
            mutableState.update { it.copy(busy = connection.id, notice = null) }
            viewModelScope.launch {
                try {
                    connections.disconnect(connection.id)
                    generation++
                    mutableState.update { state ->
                        state.copy(
                            connections = state.connections.filter { it.id != connection.id },
                            notice = ConnectionsNotice("${connection.toolkit.name} desconectado.", ok = true),
                        )
                    }
                    // Relê do servidor com a geração nova: as leituras pendentes ficam velhas.
                    load()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    if (failure is ConnectionKeyMissingException) load()
                    mutableState.update { it.copy(notice = ConnectionsNotice(CONNECTIONS_DISCONNECT_FAILURE, ok = false)) }
                } finally {
                    mutableState.update { it.copy(busy = null, confirming = null) }
                }
            }
        }
    }
