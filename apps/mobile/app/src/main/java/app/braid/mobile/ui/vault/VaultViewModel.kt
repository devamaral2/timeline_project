package app.braid.mobile.ui.vault

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.connections.CustomProvider
import app.braid.mobile.domain.connections.CustomProvidersRepository
import app.braid.mobile.domain.connections.asProvider
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.keyOwner
import app.braid.mobile.domain.vault.SavedKey
import app.braid.mobile.domain.vault.VAULT_POLL_MS
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.domain.vault.VaultSessionExpiredException
import app.braid.mobile.domain.vault.VaultTexts
import app.braid.mobile.domain.vault.savedKeys
import app.braid.mobile.domain.vault.vaultEntryPending
import app.braid.mobile.domain.vault.vaultStatusAnnouncements
import app.braid.mobile.ui.providers.KeyRemoval
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class VaultPhase { Loading, Ready, Failed, Expired }

@Immutable
data class VaultUiState(
    val phase: VaultPhase = VaultPhase.Loading,
    /** As chaves salvas, as do vault e as dos provedores do catálogo, em ordem de nome. */
    val keys: List<SavedKey> = emptyList(),
    /** A releitura que falhou com a lista à vista. */
    val listError: String? = null,
    /** O pedido de confirmar a remoção de uma chave. */
    val removal: KeyRemoval? = null,
    /** O que o leitor de tela anuncia: chave conferida, recusada ou removida. */
    val announcement: String = "",
    val refreshing: Boolean = false,
) {
    /** Alguma chave ainda pode mudar sozinha. */
    val pending: Boolean get() = phase == VaultPhase.Ready && keys.any { vaultEntryPending(it.entry) }
}

/**
 * A tela "Vault" (Configurações > Vault), como o `VaultScreen.tsx` do web: as chaves que a pessoa salvou, dos
 * modelos e das ferramentas, que se removem aqui. Uma chave nunca volta à tela. Salvar e trocar é em Provedores; a do Composio e
 * as dos outros provedores, em Conexões (ADR 0094, ADR 0098). Enquanto há
 * chave "conferindo" e a tela está à vista, a lista é relida a cada segundo; e ao voltar a ela, depois de Provedores.
 */
@HiltViewModel
class VaultViewModel
    @Inject
    constructor(
        private val vault: VaultRepository,
        private val providers: ProvidersRepository,
        private val customProviders: CustomProvidersRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(VaultUiState())
        val state: StateFlow<VaultUiState> = mutableState.asStateFlow()

        private val polling = PollingLoop(viewModelScope, VAULT_POLL_MS)
        private var visible = false
        private var left = false
        private var loaded = false

        /** Sobe a cada leitura: uma leitura mais velha que isso é descartada. */
        private var round = 0

        init {
            viewModelScope.launch { load() }
        }

        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            viewModelScope.launch {
                load()
                // Só o puxar desliga o próprio indicador: o fim de uma leitura mais antiga não o apaga.
                mutableState.update { it.copy(refreshing = false) }
            }
        }

        /**
         * "Tentar de novo" e "Entrar de novo": lê a lista outra vez. O segundo não encerra nada aqui, como o link do web:
         * se a sessão acabou mesmo, a renovação recusada a apaga e a navegação leva ao login.
         */
        fun retry() {
            mutableState.update { it.copy(phase = VaultPhase.Loading) }
            viewModelScope.launch { load() }
        }

        /**
         * A tela está à vista ou não: a releitura só anda com ela à vista. Voltar de Provedores relê a lista, porque a tela
         * ficou montada por baixo e a chave salva lá ainda não está nela.
         */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) {
                left = true
            } else if (left && loaded) {
                left = false
                viewModelScope.launch { load() }
            }
            syncPolling()
        }

        fun askRemove(name: String) {
            val saved = mutableState.value.keys.firstOrNull { it.name == name } ?: return
            mutableState.update { it.copy(removal = KeyRemoval(name, keyOwner(name, saved.label))) }
        }

        fun cancelRemove() {
            mutableState.update { if (it.removal?.busy == true) it else it.copy(removal = null) }
        }

        fun remove() {
            val removal = mutableState.value.removal ?: return
            if (removal.busy) return
            mutableState.update { it.copy(removal = removal.copy(busy = true, failed = false), announcement = "") }
            viewModelScope.launch {
                try {
                    vault.delete(removal.provider)
                    // O que acabou de sair vale mais que uma releitura começada antes.
                    round++
                    mutableState.update { state ->
                        state.copy(
                            keys = state.keys.filter { it.name != removal.provider },
                            removal = null,
                            announcement = ProvidersTexts.removed(removal.of),
                        )
                    }
                    load()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: VaultSessionExpiredException) {
                    mutableState.update { it.copy(phase = VaultPhase.Expired, removal = null) }
                } catch (_: Exception) {
                    mutableState.update { it.copy(removal = removal.copy(failed = true)) }
                }
            }
        }

        private suspend fun load() {
            val started = ++round
            try {
                val (overview, listed) =
                    coroutineScope {
                        val overview = async { vault.list() }
                        val catalog = async { providers.catalog() }
                        val custom = async { customProviders.list() }
                        overview.await() to catalog.await().providers + custom.await().providers.map(CustomProvider::asProvider)
                    }
                if (started == round) {
                    val next = savedKeys(overview.entries, listed)
                    mutableState.update { state ->
                        val changes = if (loaded) vaultStatusAnnouncements(state.keys, next) else emptyList()
                        state.copy(
                            phase = VaultPhase.Ready,
                            keys = next,
                            listError = null,
                            announcement = if (changes.isEmpty()) state.announcement else changes.joinToString(" "),
                        )
                    }
                    loaded = true
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: VaultSessionExpiredException) {
                if (started == round) mutableState.update { it.copy(phase = VaultPhase.Expired) }
            } catch (_: ProvidersSessionExpiredException) {
                if (started == round) mutableState.update { it.copy(phase = VaultPhase.Expired) }
            } catch (_: Exception) {
                if (started == round) {
                    mutableState.update {
                        // Uma releitura que falha mantém a lista à vista e só avisa.
                        it.copy(
                            phase = if (it.phase == VaultPhase.Ready) it.phase else VaultPhase.Failed,
                            listError = VaultTexts.LIST_FAILURE,
                        )
                    }
                }
            }
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(active = { visible && mutableState.value.pending }) { load() }
        }
    }
