package app.braid.mobile.ui.accesskeys

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.accesskey.ACCESS_KEY_NAME_MAX_LENGTH
import app.braid.mobile.domain.accesskey.AccessKey
import app.braid.mobile.domain.accesskey.AccessKeyLimitException
import app.braid.mobile.domain.accesskey.AccessKeyRepository
import app.braid.mobile.domain.accesskey.AccessKeySessionExpiredException
import app.braid.mobile.domain.accesskey.AccessKeyTexts
import app.braid.mobile.domain.accesskey.AccessKeyValidity
import app.braid.mobile.domain.accesskey.McpAddress
import app.braid.mobile.domain.accesskey.McpSetup
import app.braid.mobile.domain.accesskey.accessKeyExpiry
import app.braid.mobile.domain.accesskey.mcpSetups
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.vault.vaultWaitLabel
import app.braid.mobile.ui.secret.SecretDraft
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import javax.inject.Inject

enum class AccessKeysPhase { Loading, Ready, Failed, Expired }

/** Os blocos da tela, na ordem em que aparecem. */
enum class AccessKeysSection { NewKey, Setup, Create, Keys }

/** A chave recém-criada: existe só aqui, na memória, até a pessoa a fechar, a revogar ou deixar a tela. */
data class NewAccessKey(
    val id: String,
    val secret: SecretDraft,
)

@Immutable
data class AccessKeysUiState(
    val phase: AccessKeysPhase = AccessKeysPhase.Loading,
    val keys: List<AccessKey> = emptyList(),
    val newKey: NewAccessKey? = null,
    val name: String = "",
    val validity: AccessKeyValidity = AccessKeyValidity.Never,
    val creating: Boolean = false,
    val formError: String? = null,
    /** A chave cujo "Revogar" abriu a confirmação. */
    val confirming: String? = null,
    val revoking: String? = null,
    val revokeError: String? = null,
    /** A releitura que falhou com a lista à vista. */
    val listError: String? = null,
    /** O que o leitor de tela anuncia (copiada, revogada). */
    val announcement: String = "",
    /** O botão que mostra "Copiado" e o que falhou ao copiar: [COPY_KEY_TARGET] ou o id de uma configuração. */
    val copied: String? = null,
    val copyFailed: String? = null,
    val refreshing: Boolean = false,
) {
    /** Como no web: com a chave nova, a configuração vem logo depois dela; sem ela, no fim e só se houver chave. */
    val sections: List<AccessKeysSection>
        get() =
            when {
                phase != AccessKeysPhase.Ready -> emptyList()
                newKey != null ->
                    listOf(AccessKeysSection.NewKey, AccessKeysSection.Setup, AccessKeysSection.Create, AccessKeysSection.Keys)
                keys.isNotEmpty() -> listOf(AccessKeysSection.Create, AccessKeysSection.Keys, AccessKeysSection.Setup)
                else -> listOf(AccessKeysSection.Create, AccessKeysSection.Keys)
            }
}

const val COPY_KEY_TARGET = "key"

/** Os espaços que o `trim` do JavaScript tira. */
private fun Char.isBlankForWeb(): Boolean = isWhitespace() || Character.isSpaceChar(this) || this == '\uFEFF'

/**
 * A tela "Chaves de acesso" (Configurações > Chaves de acesso), como o `AccessKeysScreen.tsx` do web. A chave inteira só
 * existe em [AccessKeysUiState.newKey], na memória: nunca em `SavedStateHandle`, no disco ou em log.
 */
@HiltViewModel
class AccessKeysViewModel
    @Inject
    constructor(
        private val accessKeys: AccessKeyRepository,
        private val address: McpAddress,
        private val clock: AppClock,
        val zone: ZoneId,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(AccessKeysUiState())
        val state: StateFlow<AccessKeysUiState> = mutableState.asStateFlow()

        /** Sobe a cada leitura e a cada mudança que deu certo: uma leitura mais velha que isso é descartada. */
        private var round = 0

        /** Sobe quando a pessoa deixa a tela: a chave de uma criação pedida antes disso não aparece. */
        private var visit = 0

        init {
            viewModelScope.launch { load() }
        }

        fun now(): Instant = clock.now()

        /** Os blocos de configuração do MCP, com a chave nova dentro enquanto ela está à vista. */
        fun setups(state: AccessKeysUiState): List<McpSetup> = mcpSetups(address.url, state.newKey?.secret?.value)

        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            viewModelScope.launch {
                load()
                mutableState.update { it.copy(refreshing = false) }
            }
        }

        /**
         * "Tentar de novo" e "Entrar de novo": lê a lista outra vez. Se a sessão acabou mesmo, a renovação recusada a
         * apaga e a navegação leva ao login.
         */
        fun retry() {
            mutableState.update { it.copy(phase = AccessKeysPhase.Loading) }
            viewModelScope.launch { load() }
        }

        fun typeName(value: String) {
            mutableState.update { it.copy(name = value.take(ACCESS_KEY_NAME_MAX_LENGTH), formError = null) }
        }

        fun chooseValidity(value: AccessKeyValidity) {
            mutableState.update { it.copy(validity = value) }
        }

        fun create() {
            val current = mutableState.value
            if (current.creating) return
            val name = current.name.trim { it.isBlankForWeb() }
            if (name.isEmpty()) {
                mutableState.update { it.copy(formError = AccessKeyTexts.NAME_REQUIRED) }
                return
            }
            val asked = visit
            mutableState.update {
                it.copy(creating = true, formError = null, announcement = "", copied = null, copyFailed = null)
            }
            viewModelScope.launch {
                try {
                    val created = accessKeys.create(name, accessKeyExpiry(current.validity.days, clock.now()))
                    round++
                    val shown = NewAccessKey(created.summary.id, SecretDraft(created.key))
                    mutableState.update {
                        it.copy(
                            keys = listOf(created.summary) + it.keys,
                            newKey = if (asked == visit) shown else it.newKey,
                            name = "",
                            validity = AccessKeyValidity.Never,
                        )
                    }
                    viewModelScope.launch { load() }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: AccessKeySessionExpiredException) {
                    expire()
                } catch (limit: AccessKeyLimitException) {
                    fail(AccessKeyTexts.creationLimit(vaultWaitLabel(limit.retryAfterSeconds)))
                } catch (_: Exception) {
                    fail(AccessKeyTexts.CREATE_FAILURE)
                } finally {
                    mutableState.update { it.copy(creating = false) }
                }
            }
        }

        fun askRevoke(id: String) {
            mutableState.update { it.copy(confirming = id, revokeError = null) }
        }

        fun cancelRevoke() {
            mutableState.update { it.copy(confirming = null, revokeError = null) }
        }

        fun revoke(key: AccessKey) {
            if (mutableState.value.revoking != null) return
            mutableState.update { it.copy(revoking = key.id, revokeError = null, announcement = "") }
            viewModelScope.launch {
                try {
                    accessKeys.revoke(key.id)
                    round++
                    mutableState.update { state ->
                        state.copy(
                            keys = state.keys.filterNot { it.id == key.id },
                            newKey = state.newKey?.takeUnless { it.id == key.id },
                            confirming = null,
                            announcement = AccessKeyTexts.revoked(key.name),
                        )
                    }
                    viewModelScope.launch { load() }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: AccessKeySessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(revokeError = AccessKeyTexts.REVOKE_FAILURE) }
                } finally {
                    mutableState.update { it.copy(revoking = null) }
                }
            }
        }

        /** "Já guardei a chave". */
        fun dismissKey() {
            mutableState.update { it.copy(newKey = null, copied = null, copyFailed = null) }
        }

        /** A pessoa saiu da tela: a chave inteira é esquecida e não volta. */
        fun forgetKey() {
            visit++
            dismissKey()
        }

        /** O botão [target] copiou: [done] é o que o leitor de tela anuncia. */
        fun copied(
            target: String,
            done: String,
        ) {
            mutableState.update { it.copy(copied = target, copyFailed = null, announcement = done) }
        }

        fun copyFailed(target: String) {
            mutableState.update { it.copy(copied = null, copyFailed = target, announcement = "") }
        }

        private fun fail(message: String) {
            mutableState.update { it.copy(formError = message) }
        }

        private fun expire() {
            mutableState.update { it.copy(phase = AccessKeysPhase.Expired, newKey = null, confirming = null) }
        }

        private suspend fun load() {
            val started = ++round
            try {
                val keys = accessKeys.list()
                if (started == round) {
                    mutableState.update { it.copy(phase = AccessKeysPhase.Ready, keys = keys, listError = null) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: AccessKeySessionExpiredException) {
                if (started == round) expire()
            } catch (_: Exception) {
                if (started == round) {
                    mutableState.update {
                        // Uma releitura que falha mantém a lista à vista e só avisa.
                        it.copy(
                            phase = if (it.phase == AccessKeysPhase.Ready) it.phase else AccessKeysPhase.Failed,
                            listError = AccessKeyTexts.LIST_FAILURE,
                        )
                    }
                }
            }
        }
    }
