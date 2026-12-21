package app.braid.mobile.ui.vault

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VAULT_POLL_MS
import app.braid.mobile.domain.vault.VaultEntry
import app.braid.mobile.domain.vault.VaultInvalidKeyException
import app.braid.mobile.domain.vault.VaultNotReadyException
import app.braid.mobile.domain.vault.VaultRateLimitException
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.domain.vault.VaultSessionExpiredException
import app.braid.mobile.domain.vault.VaultTexts
import app.braid.mobile.domain.vault.vaultEntryPending
import app.braid.mobile.domain.vault.vaultServiceLabel
import app.braid.mobile.domain.vault.vaultStatusAnnouncements
import app.braid.mobile.domain.vault.vaultWaitLabel
import app.braid.mobile.ui.secret.SecretDraft
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class VaultPhase { Loading, Ready, Failed, Expired }

enum class VaultAction { Save, Delete }

/** A gravação ou o apagar em andamento; trava os campos e os botões. */
data class VaultBusy(
    val action: VaultAction,
    val name: String,
)

@Immutable
data class VaultUiState(
    val phase: VaultPhase = VaultPhase.Loading,
    /** `false`: o servidor não tem o par do vault; nada pode ser salvo. */
    val ready: Boolean = true,
    val entries: List<VaultEntry> = emptyList(),
    /** O digitado e ainda não enviado, por serviço. */
    val drafts: Map<String, SecretDraft> = emptyMap(),
    val formErrors: Map<String, String> = emptyMap(),
    val busy: VaultBusy? = null,
    /** O serviço cujo "Apagar" abriu a confirmação. */
    val confirming: String? = null,
    val deleteError: String? = null,
    /** A releitura que falhou com a lista à vista. */
    val listError: String? = null,
    /** O que o leitor de tela anuncia: salva, conferida, recusada, apagada. */
    val announcement: String = "",
    val refreshing: Boolean = false,
) {
    fun draft(name: String): String = drafts[name]?.value.orEmpty()

    val hasAnyStored: Boolean get() = entries.any { it.hasKey }

    /** Alguma chave ainda pode mudar sozinha. */
    val pending: Boolean get() = phase == VaultPhase.Ready && ready && entries.any(::vaultEntryPending)
}

/**
 * A tela "Vault" (Configurações > Vault), como o `VaultScreen.tsx` do web. A chave digitada só existe em
 * [VaultUiState.drafts], na memória, até o envio dar certo, o serviço ser apagado, a sessão vencer ou a tela ser deixada.
 * Enquanto há chave "conferindo" e a tela está à vista, a lista é relida a cada segundo.
 */
@HiltViewModel
class VaultViewModel
    @Inject
    constructor(
        private val vault: VaultRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(VaultUiState())
        val state: StateFlow<VaultUiState> = mutableState.asStateFlow()

        private val polling = PollingLoop(viewModelScope, VAULT_POLL_MS)
        private var visible = false
        private var loaded = false

        /** Sobe a cada leitura e a cada mudança que deu certo: uma leitura mais velha que isso é descartada. */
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

        /** A tela está à vista ou não: a releitura só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
        }

        fun type(
            name: String,
            value: String,
        ) {
            val draft = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH))
            mutableState.update { it.copy(drafts = it.drafts + (name to draft), formErrors = it.formErrors - name) }
        }

        /** A pessoa saiu da tela: o que ela digitou e não enviou é esquecido. */
        fun forgetDrafts() {
            mutableState.update { it.copy(drafts = emptyMap()) }
        }

        fun save(name: String) {
            val current = mutableState.value
            if (current.busy != null || !current.ready) return
            val service = vaultServiceLabel(name)
            val value = current.draft(name).trim { it.isWhitespace() || Character.isSpaceChar(it) || it == '\uFEFF' }
            val problem =
                when {
                    value.isEmpty() -> VaultTexts.keyRequired(service)
                    value.length < VAULT_KEY_MIN_LENGTH -> VaultTexts.INVALID_KEY
                    else -> null
                }
            if (problem != null) {
                mutableState.update { it.copy(formErrors = it.formErrors + (name to problem)) }
                return
            }
            mutableState.update {
                it.copy(busy = VaultBusy(VaultAction.Save, name), formErrors = it.formErrors - name, announcement = "")
            }
            viewModelScope.launch {
                try {
                    val saved = vault.save(name, value)
                    round++
                    mutableState.update { state ->
                        state.copy(
                            entries = state.entries.map { if (it.name == name) saved else it },
                            drafts = state.drafts - name,
                            announcement = VaultTexts.savedAnnouncement(service, saved.current != null),
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: VaultSessionExpiredException) {
                    expire()
                } catch (limit: VaultRateLimitException) {
                    fail(name, VaultTexts.rateLimited(vaultWaitLabel(limit.retryAfterSeconds)))
                } catch (_: VaultNotReadyException) {
                    mutableState.update { it.copy(ready = false) }
                    fail(name, VaultTexts.NOT_READY_SAVE)
                } catch (_: VaultInvalidKeyException) {
                    fail(name, VaultTexts.INVALID_KEY)
                } catch (_: Exception) {
                    fail(name, VaultTexts.SAVE_FAILURE)
                } finally {
                    mutableState.update { it.copy(busy = null) }
                    syncPolling()
                }
            }
        }

        fun askDelete(name: String) {
            mutableState.update { it.copy(confirming = name, deleteError = null) }
        }

        fun cancelDelete() {
            mutableState.update { it.copy(confirming = null, deleteError = null) }
        }

        fun delete(name: String) {
            if (mutableState.value.busy != null) return
            mutableState.update { it.copy(busy = VaultBusy(VaultAction.Delete, name), deleteError = null, announcement = "") }
            viewModelScope.launch {
                try {
                    vault.delete(name)
                    round++
                    mutableState.update { state ->
                        state.copy(
                            entries = state.entries.map { if (it.name == name) VaultEntry(name) else it },
                            drafts = state.drafts - name,
                            formErrors = state.formErrors - name,
                            confirming = null,
                            announcement = VaultTexts.deleted(vaultServiceLabel(name)),
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: VaultSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(deleteError = VaultTexts.DELETE_FAILURE) }
                } finally {
                    mutableState.update { it.copy(busy = null) }
                    syncPolling()
                }
            }
        }

        private fun fail(
            name: String,
            message: String,
        ) {
            mutableState.update { it.copy(formErrors = it.formErrors + (name to message)) }
        }

        private fun expire() {
            mutableState.update { it.copy(phase = VaultPhase.Expired, drafts = emptyMap()) }
        }

        private suspend fun load() {
            val started = ++round
            try {
                val overview = vault.list()
                if (started == round) {
                    mutableState.update { state ->
                        val changes = if (loaded) vaultStatusAnnouncements(state.entries, overview.entries) else emptyList()
                        state.copy(
                            phase = VaultPhase.Ready,
                            ready = overview.ready,
                            entries = overview.entries,
                            listError = null,
                            announcement = if (changes.isEmpty()) state.announcement else changes.joinToString(" "),
                        )
                    }
                    loaded = true
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: VaultSessionExpiredException) {
                if (started == round) expire()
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
