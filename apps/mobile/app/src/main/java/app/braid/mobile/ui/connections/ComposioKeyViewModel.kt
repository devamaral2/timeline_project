package app.braid.mobile.ui.connections

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.providers.COMPOSIO_SERVICE
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.keyOwner
import app.braid.mobile.domain.providers.pendingCheck
import app.braid.mobile.domain.providers.toolProviders
import app.braid.mobile.domain.providers.wayStatus
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VAULT_POLL_MS
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.ui.providers.KeyForm
import app.braid.mobile.ui.providers.KeyRemoval
import app.braid.mobile.ui.providers.keySaveFailure
import app.braid.mobile.ui.secret.SecretDraft
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

@Immutable
data class ComposioKeyUiState(
    /** A chave do Composio no vault, no formato de um provedor sem modelos; nulo até a primeira leitura. */
    val provider: Provider? = null,
    /** Sem o par do vault nada pode ser salvo. */
    val canSave: Boolean = true,
    val failed: Boolean = false,
    val form: KeyForm = KeyForm(COMPOSIO_SERVICE),
    /** O campo de trocar está aberto (só com a chave em uso). */
    val swapping: Boolean = false,
    /** Uma chave foi enviada e ainda não substituiu a em uso. */
    val sent: Boolean = false,
    val removal: KeyRemoval? = null,
    /** Sobe quando a chave em uso muda (outra aceita, ou a mesma recusada): as contas e o catálogo são outros. */
    val changes: Int = 0,
    /** Sobe quando a chave é removida. */
    val removals: Int = 0,
) {
    /** O Composio aceitou a chave: as contas e o catálogo já podem ser lidos. */
    val accepted: Boolean get() = provider?.connected == true

    /** A chave que valia e foi recusada: o campo só fala da chave nova, então a tela diz por que pede outra. */
    val refusal: String?
        get() =
            provider
                ?.takeIf { it.current?.status == VaultKeyStatus.Rejected && it.candidate == null }
                ?.let { wayStatus(KeyWay.Key, it, tool = true).text }
}

/** A situação relida: diz se a chave que valia deu lugar a outra, ou deixou de valer. */
private fun ComposioKeyUiState.with(next: Provider?): ComposioKeyUiState {
    val before = provider?.current
    val now = next?.current
    val changed = before != null && now != null && (before.savedAt != now.savedAt || before.status != now.status)
    return if (changed) copy(provider = next, changes = changes + 1, swapping = false, sent = false) else copy(provider = next)
}

/**
 * A chave do Composio na própria tela Conexões, o único lugar que a salva (ADR 0094), como o `useComposioKey` do web: colar, trocar e
 * remover. Enquanto ela confere, com a tela à vista, a situação é relida.
 */
@HiltViewModel
class ComposioKeyViewModel
    @Inject
    constructor(
        private val vault: VaultRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ComposioKeyUiState())
        val state: StateFlow<ComposioKeyUiState> = mutableState.asStateFlow()

        private val polling = PollingLoop(viewModelScope, VAULT_POLL_MS)
        private var visible = false

        /** A vez da leitura: o que acabou de ser gravado vale mais que uma releitura começada antes. */
        private var round = 0

        /** À vista, lê a situação; fora dela, para de perguntar e esquece o que foi digitado. */
        fun setVisible(value: Boolean) {
            visible = value
            if (value) load() else mutableState.update { it.copy(form = KeyForm(COMPOSIO_SERVICE), swapping = false) }
            syncPolling()
        }

        fun load() {
            viewModelScope.launch { read() }
        }

        /** "Trocar" e "Cancelar": abre e fecha o campo; fechar esquece o que foi digitado. */
        fun toggleSwap() {
            mutableState.update { it.copy(swapping = !it.swapping, form = KeyForm(COMPOSIO_SERVICE)) }
        }

        fun askRemove() {
            mutableState.update { it.copy(removal = KeyRemoval(COMPOSIO_SERVICE, keyOwner(COMPOSIO_SERVICE, ""))) }
        }

        fun cancelRemove() {
            mutableState.update { if (it.removal?.busy == true) it else it.copy(removal = null) }
        }

        fun remove() {
            val removal = mutableState.value.removal ?: return
            if (removal.busy) return
            mutableState.update { it.copy(removal = removal.copy(busy = true, failed = false)) }
            viewModelScope.launch {
                try {
                    vault.delete(COMPOSIO_SERVICE)
                    round++
                    mutableState.update {
                        ComposioKeyUiState(
                            provider = it.provider?.copy(current = null, candidate = null, connected = false),
                            canSave = it.canSave,
                            changes = it.changes,
                            removals = it.removals + 1,
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    mutableState.update { it.copy(removal = removal.copy(failed = true)) }
                }
                syncPolling()
            }
        }

        fun type(value: String) {
            mutableState.update {
                it.copy(form = it.form.copy(draft = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH)), problem = null))
            }
        }

        fun save() {
            val current = mutableState.value
            val value =
                current.form.draft.value
                    .trim()
            if (current.form.saving || !current.canSave || value.length < VAULT_KEY_MIN_LENGTH) return
            mutableState.update { it.copy(form = it.form.copy(saving = true, problem = null)) }
            viewModelScope.launch {
                try {
                    val saved = vault.save(COMPOSIO_SERVICE, value)
                    round++
                    mutableState.update {
                        it.copy(form = KeyForm(COMPOSIO_SERVICE), sent = true).with(
                            toolProviders(listOf(saved)).firstOrNull() ?: it.provider,
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    mutableState.update { it.copy(form = it.form.copy(saving = false, problem = keySaveFailure(failure))) }
                }
                syncPolling()
            }
        }

        private suspend fun read() {
            val started = ++round
            try {
                val overview = vault.list()
                if (started != round) return
                mutableState.update {
                    it
                        .copy(canSave = overview.ready, failed = false)
                        .with(toolProviders(overview.entries).firstOrNull { entry -> entry.id == COMPOSIO_SERVICE })
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (started == round) mutableState.update { it.copy(failed = true) }
            }
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(active = { visible && pendingCheck(listOfNotNull(mutableState.value.provider)) }) { read() }
        }
    }
