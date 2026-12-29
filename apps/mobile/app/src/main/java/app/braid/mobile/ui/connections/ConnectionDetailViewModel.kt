package app.braid.mobile.ui.connections

import androidx.compose.runtime.Immutable
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.connections.Connection
import app.braid.mobile.domain.connections.ConnectionKeyMissingException
import app.braid.mobile.domain.connections.ConnectionStart
import app.braid.mobile.domain.connections.ConnectionsRepository
import app.braid.mobile.domain.connections.GuideRefreshLimitException
import app.braid.mobile.domain.connections.GuideRefreshRefusedException
import app.braid.mobile.domain.connections.GuideStatus
import app.braid.mobile.domain.connections.ServiceKeyField
import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.domain.connections.ToolAccess
import app.braid.mobile.domain.connections.ToolkitDetail
import app.braid.mobile.domain.connections.ToolkitNotFoundException
import app.braid.mobile.domain.connections.ToolkitTool
import app.braid.mobile.domain.polling.PollingLoop
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Intervalo de consulta enquanto o guia inicial da 1ª visita está em geração, igual ao web. */
const val TOOLKIT_GUIDE_POLL_MS = 2_000L

internal const val GUIDE_REFRESH_FAILURE = "Não foi possível atualizar o guia inicial. Tente novamente."
internal const val GUIDE_REFRESH_LIMIT_NOTICE = "O guia deste serviço já foi atualizado 3 vezes nesta semana."
internal const val PROMPT_COPIED_NOTICE = "Pedido copiado para colar no chat."
internal const val PROMPT_COPY_FAILED_NOTICE = "Não foi possível copiar automaticamente. Selecione o texto do exemplo."

enum class ConnectionDetailPhase { Loading, Ready, KeyMissing, NotFound, Failed }

enum class ToolFilter(
    val label: String,
) {
    All("Todas"),
    Read("Leitura"),
    Write("Escrita"),
    Send("Envio"),
    Chat("No chat"),
}

/** Quantas ferramentas a lista do detalhe mostra de cada vez (o `TOOLS_PAGE` do web). */
const val TOOLS_PAGE = 100

/** O botão do próximo bloco: quantas entram e quantas já estão à vista do total filtrado (o `moreToolsLabel` do web). */
fun moreToolsLabel(
    shown: Int,
    total: Int,
): String = "Mostrar mais ${minOf(TOOLS_PAGE, total - shown)} · $shown de $total"

@Immutable
data class ConnectionDetailUiState(
    val phase: ConnectionDetailPhase = ConnectionDetailPhase.Loading,
    val detail: ToolkitDetail? = null,
    val busy: String? = null,
    val confirmingId: String? = null,
    val notice: ConnectionsNotice? = null,
    /** O que foi digitado na seção "Chave de API" (`detail.keyForm`). */
    val keyDraft: ServiceKeyDraft = ServiceKeyDraft(),
    /** O diálogo de "Conectar", num serviço sem login. */
    val asking: AskedServiceKey? = null,
    val refreshing: Boolean = false,
    val refreshingGuide: Boolean = false,
    val toolQuery: String = "",
    val toolFilter: ToolFilter = ToolFilter.All,
    val expandedToolSlugs: Set<String> = emptySet(),
    val copiedPromptIndex: Int? = null,
    /** Quantas ferramentas filtradas a lista mostra: um serviço como o GitHub tem mais de 1300. */
    val toolsShown: Int = TOOLS_PAGE,
) {
    val hasChatTools: Boolean
        get() = detail?.tools?.any { it.enabledInChat } == true

    val filteredTools: List<ToolkitTool>
        get() {
            val tools = detail?.tools.orEmpty()
            val normalizedQuery = toolQuery.trim().lowercase()
            return tools.filter { tool ->
                val matchesFilter =
                    when (toolFilter) {
                        ToolFilter.All -> true
                        ToolFilter.Read -> tool.access == ToolAccess.Read
                        ToolFilter.Write -> tool.access == ToolAccess.Write
                        ToolFilter.Send -> tool.access == ToolAccess.Send
                        ToolFilter.Chat -> tool.enabledInChat
                    }
                if (!matchesFilter) return@filter false
                if (normalizedQuery.isEmpty()) return@filter true
                tool.slug.lowercase().contains(normalizedQuery) ||
                    tool.name.lowercase().contains(normalizedQuery) ||
                    tool.description.lowercase().contains(normalizedQuery)
            }
        }
}

/**
 * Detalhe de um serviço do Composio (`GET /api/ai/connections/toolkits/{slug}`):
 * contas ligadas, a chave de API de um serviço sem login, fatos, links oficiais do MCP e do toolkit,
 * explorador de ferramentas disponíveis e guia inicial gerado na 1ª visita com polling automático enquanto `generating`.
 */
@HiltViewModel
class ConnectionDetailViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val connections: ConnectionsRepository,
    ) : ViewModel() {
        private val slug: String = checkNotNull(savedState["slug"]) { "A rota do detalhe de conexão exige o slug." }

        private val mutableState = MutableStateFlow(ConnectionDetailUiState())
        val state: StateFlow<ConnectionDetailUiState> = mutableState.asStateFlow()

        private val mutableLinks = Channel<String>(Channel.BUFFERED)

        /** Os Connect Links do Composio a abrir no navegador externo. */
        val links: Flow<String> = mutableLinks.receiveAsFlow()

        private var visible = false
        private var away = false
        private val polling = PollingLoop(viewModelScope, TOOLKIT_GUIDE_POLL_MS)

        /**
         * Sobe a cada mutação que deu certo (desconectar, ligar com chave, atualizar o guia). Uma leitura que começou antes dela pode
         * chegar depois e desfazê-la (a conta que reaparece, o guia pronto no lugar do que está sendo gerado); ela só
         * escreve se ainda está na geração em que começou.
         */
        private var generation = 0

        init {
            load()
        }

        fun retry() {
            mutableState.value = ConnectionDetailUiState(phase = ConnectionDetailPhase.Loading)
            load()
        }

        /** O Composio aceitou a chave colada nesta tela: o detalhe aparece sem outro toque. */
        fun keyReady() = load()

        /** Puxar para recarregar sem apagar o conteúdo já carregado. */
        fun refresh() {
            val current = mutableState.value
            val refreshable = current.phase == ConnectionDetailPhase.Ready || current.phase == ConnectionDetailPhase.KeyMissing
            if (!refreshable || current.refreshing) return
            mutableState.update { it.copy(refreshing = true, confirmingId = null) }
            val started = generation
            viewModelScope.launch {
                try {
                    val updated = connections.detail(slug)
                    mutableState.update {
                        if (started !=
                            generation
                        ) {
                            it.copy(refreshing = false)
                        } else {
                            it.copy(phase = ConnectionDetailPhase.Ready, detail = updated, refreshing = false, notice = null)
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ConnectionKeyMissingException) {
                    mutableState.update {
                        if (started != generation) {
                            it.copy(refreshing = false)
                        } else {
                            it.copy(phase = ConnectionDetailPhase.KeyMissing, detail = null, refreshing = false)
                        }
                    }
                } catch (_: ToolkitNotFoundException) {
                    mutableState.update {
                        if (started != generation) {
                            it.copy(refreshing = false)
                        } else {
                            it.copy(phase = ConnectionDetailPhase.NotFound, detail = null, refreshing = false)
                        }
                    }
                } catch (_: Exception) {
                    mutableState.update {
                        if (started != generation) {
                            it.copy(refreshing = false)
                        } else {
                            it.copy(refreshing = false, notice = ConnectionsNotice(CONNECTIONS_FAILURE, ok = false))
                        }
                    }
                }
                syncPolling()
            }
        }

        /** A tela está à vista ou saiu dela: o polling do guia inicial só roda com a tela visível. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
        }

        fun onPause() {
            away = true
        }

        /** Ao voltar do navegador externo (Connect Link), relê os detalhes para refletir a nova conta. */
        fun onResume() {
            if (!away) return
            away = false
            load()
        }

        private fun load() {
            mutableState.update { it.copy(confirmingId = null) }
            val started = generation
            viewModelScope.launch {
                try {
                    val loaded = connections.detail(slug)
                    if (started != generation) {
                        reloadIfStillLoading()
                        syncPolling()
                        return@launch
                    }
                    mutableState.update {
                        it.copy(
                            phase = ConnectionDetailPhase.Ready,
                            detail = loaded,
                            confirmingId = null,
                            notice = if (it.phase == ConnectionDetailPhase.Ready) it.notice else null,
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ConnectionKeyMissingException) {
                    if (started != generation) {
                        reloadIfStillLoading()
                    } else {
                        mutableState.update { it.copy(phase = ConnectionDetailPhase.KeyMissing, detail = null) }
                    }
                } catch (_: ToolkitNotFoundException) {
                    if (started != generation) {
                        reloadIfStillLoading()
                    } else {
                        mutableState.update { it.copy(phase = ConnectionDetailPhase.NotFound, detail = null) }
                    }
                } catch (_: Exception) {
                    if (started != generation) {
                        reloadIfStillLoading()
                        syncPolling()
                        return@launch
                    }
                    mutableState.update { current ->
                        current.copy(
                            phase = if (current.phase == ConnectionDetailPhase.Ready) current.phase else ConnectionDetailPhase.Failed,
                            notice = ConnectionsNotice(CONNECTIONS_FAILURE, ok = false),
                        )
                    }
                }
                syncPolling()
            }
        }

        /** Uma leitura velha foi descartada antes de a tela ter qualquer conteúdo: sem ela a tela ficaria em "Loading". */
        private fun reloadIfStillLoading() {
            if (mutableState.value.phase == ConnectionDetailPhase.Loading) load()
        }

        private fun isGenerating(): Boolean {
            val current = mutableState.value
            return current.phase == ConnectionDetailPhase.Ready &&
                current.detail?.guide?.status == GuideStatus.Generating
        }

        private fun syncPolling() {
            polling.sync(active = { visible && isGenerating() }) {
                // A leitura do polling tem a sua própria geração: uma carga pendente começada antes (o pull-refresh) fica
                // velha e não devolve o guia "gerando" por cima do pronto que o polling trouxe.
                val started = ++generation
                try {
                    val updated = connections.detail(slug)
                    mutableState.update { current ->
                        if (started != generation ||
                            current.phase != ConnectionDetailPhase.Ready
                        ) {
                            current
                        } else {
                            current.copy(detail = updated)
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ConnectionKeyMissingException) {
                    mutableState.update { it.copy(phase = ConnectionDetailPhase.KeyMissing, detail = null) }
                } catch (_: Exception) {
                    // Falha transitória mantém o estado visível e continua tentando no próximo ciclo.
                }
            }
        }

        fun setToolQuery(query: String) {
            mutableState.update { it.copy(toolQuery = query, toolsShown = TOOLS_PAGE) }
        }

        fun setToolFilter(filter: ToolFilter) {
            mutableState.update { it.copy(toolFilter = filter, toolsShown = TOOLS_PAGE) }
        }

        /** Mostra o próximo bloco de ferramentas. */
        fun showMoreTools() {
            mutableState.update { it.copy(toolsShown = it.toolsShown + TOOLS_PAGE) }
        }

        fun toggleToolParams(toolSlug: String) {
            mutableState.update { current ->
                val updated =
                    if (toolSlug in current.expandedToolSlugs) {
                        current.expandedToolSlugs - toolSlug
                    } else {
                        current.expandedToolSlugs + toolSlug
                    }
                current.copy(expandedToolSlugs = updated)
            }
        }

        fun refreshGuide() {
            val current = mutableState.value
            if (current.phase != ConnectionDetailPhase.Ready || current.refreshingGuide) return
            mutableState.update {
                it.copy(refreshingGuide = true, confirmingId = null, notice = null, copiedPromptIndex = null)
            }
            viewModelScope.launch {
                try {
                    val nextGuide = connections.refreshGuide(slug)
                    generation++
                    mutableState.update { state ->
                        val detail = state.detail ?: return@update state
                        state.copy(detail = detail.copy(guide = nextGuide))
                    }
                    // Relê do servidor com a geração nova: as leituras pendentes ficam velhas.
                    load()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (refused: GuideRefreshRefusedException) {
                    mutableState.update { it.copy(notice = ConnectionsNotice(refused.text, ok = false)) }
                } catch (_: GuideRefreshLimitException) {
                    // Passou do limite da semana: a releitura traz a data em que a próxima cabe.
                    mutableState.update { it.copy(notice = ConnectionsNotice(GUIDE_REFRESH_LIMIT_NOTICE, ok = false)) }
                    load()
                } catch (failure: Exception) {
                    if (failure is ConnectionKeyMissingException) load()
                    mutableState.update { it.copy(notice = ConnectionsNotice(GUIDE_REFRESH_FAILURE, ok = false)) }
                } finally {
                    mutableState.update { it.copy(refreshingGuide = false) }
                    syncPolling()
                }
            }
        }

        fun markPromptCopied(index: Int) {
            mutableState.update {
                it.copy(copiedPromptIndex = index, notice = ConnectionsNotice(PROMPT_COPIED_NOTICE, ok = true))
            }
        }

        fun onPromptCopyFailed() {
            mutableState.update {
                it.copy(notice = ConnectionsNotice(PROMPT_COPY_FAILED_NOTICE, ok = false))
            }
        }

        fun connect() {
            if (mutableState.value.busy != null) return
            val actionKey = "connect:$slug"
            mutableState.update { it.copy(busy = actionKey, notice = null, confirmingId = null) }
            viewModelScope.launch {
                try {
                    when (val next = connections.start(slug)) {
                        is ConnectionStart.AskKey ->
                            mutableState.update { state ->
                                state.copy(asking = state.detail?.let { AskedServiceKey(it.toToolkit(), next.form) })
                            }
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

        /** O campo da seção "Chave de API". */
        fun typeKey(
            field: ServiceKeyField,
            value: String,
        ) = mutableState.update { it.copy(keyDraft = it.keyDraft.typed(field, value)) }

        fun saveKey() {
            val current = mutableState.value
            val detail = current.detail ?: return
            val form = detail.keyForm ?: return
            val draft = current.keyDraft
            if (!draft.canSave(form)) return
            mutableState.update { it.copy(keyDraft = it.keyDraft.copy(saving = true, problem = null)) }
            sendKey(detail.name, draft.credentials(form), forget = { it.copy(keyDraft = ServiceKeyDraft()) }) { state, problem ->
                state.copy(keyDraft = state.keyDraft.copy(saving = false, problem = problem))
            }
        }

        /** O campo do diálogo de "Conectar". */
        fun typeAskedKey(
            field: ServiceKeyField,
            value: String,
        ) = mutableState.update { it.copy(asking = it.asking?.let { asked -> asked.copy(draft = asked.draft.typed(field, value)) }) }

        /** "Cancelar" e o voltar fecham o diálogo e esquecem o que foi digitado; enquanto salva, ele espera a resposta. */
        fun dismissAskedKey() {
            mutableState.update { if (it.asking?.draft?.saving == true) it else it.copy(asking = null) }
        }

        fun saveAskedKey() {
            val asked = mutableState.value.asking ?: return
            if (!asked.draft.canSave(asked.form)) return
            mutableState.update { it.copy(asking = asked.copy(draft = asked.draft.copy(saving = true, problem = null))) }
            sendKey(asked.service.name, asked.draft.credentials(asked.form), forget = { it.copy(asking = null) }) { state, problem ->
                state.copy(asking = state.asking?.let { it.copy(draft = it.draft.copy(saving = false, problem = problem)) })
            }
        }

        /** Aceita, a conta nova aparece na releitura e [forget] tira a chave da memória; com problema, [refuse] a deixa no campo. */
        private fun sendKey(
            service: String,
            credentials: Map<String, String>,
            forget: (ConnectionDetailUiState) -> ConnectionDetailUiState,
            refuse: (ConnectionDetailUiState, String) -> ConnectionDetailUiState,
        ) {
            viewModelScope.launch {
                when (val outcome = connections.sendServiceKey(slug, credentials)) {
                    ServiceKeyOutcome.Saved -> {
                        generation++
                        mutableState.update {
                            forget(it).copy(notice = ConnectionsNotice(ServiceKeyTexts.saved(service), ok = true))
                        }
                        load()
                    }
                    ServiceKeyOutcome.ComposioKeyMissing -> {
                        mutableState.update(forget)
                        load()
                    }
                    is ServiceKeyOutcome.Problem -> mutableState.update { refuse(it, outcome.text) }
                }
            }
        }

        fun disconnect(account: Connection) {
            val current = mutableState.value
            if (current.busy != null) return
            if (current.confirmingId != account.id) {
                mutableState.update { it.copy(confirmingId = account.id) }
                return
            }
            val toolkitName = current.detail?.name ?: account.toolkit.name
            mutableState.update { it.copy(busy = account.id, notice = null) }
            viewModelScope.launch {
                try {
                    connections.disconnect(account.id)
                    generation++
                    mutableState.update { state ->
                        val detail = state.detail ?: return@update state
                        state.copy(
                            detail = detail.copy(accounts = detail.accounts.filter { it.id != account.id }),
                            notice = ConnectionsNotice("$toolkitName desconectado.", ok = true),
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
                    mutableState.update { it.copy(busy = null, confirmingId = null) }
                }
            }
        }
    }
