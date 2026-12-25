package app.braid.mobile.ui.vault

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.vault.SavedKey
import app.braid.mobile.domain.vault.VAULT_POLL_MS
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.domain.vault.VaultSessionExpiredException
import app.braid.mobile.domain.vault.VaultTexts
import app.braid.mobile.domain.vault.savedKeys
import app.braid.mobile.domain.vault.vaultEntryPending
import app.braid.mobile.domain.vault.vaultStatusAnnouncements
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
    /** O que o leitor de tela anuncia: chave conferida ou recusada. */
    val announcement: String = "",
    val refreshing: Boolean = false,
) {
    /** Alguma chave ainda pode mudar sozinha. */
    val pending: Boolean get() = phase == VaultPhase.Ready && keys.any { vaultEntryPending(it.entry) }
}

/**
 * A tela "Vault" (Configurações > Vault), como o `VaultScreen.tsx` do web: a consulta das chaves que a pessoa salvou, dos
 * modelos e das ferramentas. Uma chave nunca volta à tela. Salvar, trocar e remover é em Provedores (ADR 0094). Enquanto há
 * chave "conferindo" e a tela está à vista, a lista é relida a cada segundo; e ao voltar a ela, depois de Provedores.
 */
@HiltViewModel
class VaultViewModel
    @Inject
    constructor(
        private val vault: VaultRepository,
        private val providers: ProvidersRepository,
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

        private suspend fun load() {
            val started = ++round
            try {
                val (overview, catalog) =
                    coroutineScope {
                        val overview = async { vault.list() }
                        val catalog = async { providers.catalog() }
                        overview.await() to catalog.await()
                    }
                if (started == round) {
                    val next = savedKeys(overview.entries, catalog.providers)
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
