package app.braid.mobile.ui.providers

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.PROVIDERS_POLL_MS
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProviderChoiceRefusedException
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.RouterChoice
import app.braid.mobile.domain.providers.RouterModel
import app.braid.mobile.domain.providers.UsableModel
import app.braid.mobile.domain.providers.defaultSaveProblemText
import app.braid.mobile.domain.providers.filterProviders
import app.braid.mobile.domain.providers.preferredEffort
import app.braid.mobile.domain.providers.providerKeyProblem
import app.braid.mobile.domain.providers.providerKeyValue
import app.braid.mobile.domain.providers.providerModelKey
import app.braid.mobile.domain.providers.providerPending
import app.braid.mobile.domain.providers.providerStatusAnnouncements
import app.braid.mobile.domain.providers.routerSaveProblemText
import app.braid.mobile.domain.providers.usableModels
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VaultInvalidKeyException
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultNotReadyException
import app.braid.mobile.domain.vault.VaultRateLimitException
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.domain.vault.VaultSessionExpiredException
import app.braid.mobile.domain.vault.vaultWaitLabel
import app.braid.mobile.ui.secret.SecretDraft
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

enum class ProvidersPhase { Loading, Ready, Failed, Expired }

enum class ProviderAction { Save, Delete }

/** A gravação ou o apagar de uma chave em andamento; trava os campos e os botões. */
data class ProviderBusy(
    val action: ProviderAction,
    val id: String,
)

/** A gravação de uma escolha de modelo em andamento. */
enum class ChoiceBusy { Default, Router, Clear }

@Immutable
data class ProvidersUiState(
    val phase: ProvidersPhase = ProvidersPhase.Loading,
    val catalog: ProvidersCatalog? = null,
    val defaultModel: DefaultModel? = null,
    val routerModel: RouterModel? = null,
    /** O uso grátis (spec #436); `null` quando não deu para ler, e a tela segue sem a seção. */
    val freeUsage: FreeUsage? = null,
    val query: String = "",
    /** O digitado e ainda não enviado, por provedor. */
    val drafts: Map<String, SecretDraft> = emptyMap(),
    val formErrors: Map<String, String> = emptyMap(),
    val busy: ProviderBusy? = null,
    /** O provedor cujo "Apagar" abriu a confirmação. */
    val confirming: String? = null,
    val deleteError: String? = null,
    val choiceBusy: ChoiceBusy? = null,
    val defaultFormError: String? = null,
    val routerFormError: String? = null,
    /** O modelo (`provedor::modelo`) e o esforço que a pessoa marcou e ainda não gravou. */
    val defaultPick: String? = null,
    val effortPick: ModelEffort? = null,
    val routerPick: String? = null,
    /** A releitura que falhou com a tela à vista. */
    val listError: String? = null,
    /** O que o leitor de tela anuncia: salva, conferida, recusada, apagada, modelos salvos. */
    val announcement: String = "",
    val refreshing: Boolean = false,
) {
    fun draft(id: String): String = drafts[id]?.value.orEmpty()

    val providers: List<Provider> get() = catalog?.providers.orEmpty()

    val filteredProviders: List<Provider> get() = filterProviders(providers, query)

    /** Os modelos de quem a pessoa ligou. */
    val defaultOptions: List<UsableModel> get() = usableModels(providers)

    /** Os modelos do roteador: só os provedores que o servidor permite, e ligados. */
    val routerOptions: List<UsableModel> get() = usableModels(providers, routerModel?.providers.orEmpty())

    private val currentDefaultKey: String
        get() =
            defaultModel
                ?.choice
                ?.takeIf { choice -> defaultOptions.any { it.provider == choice.provider && it.model == choice.model } }
                ?.let { providerModelKey(it.provider, it.model) }
                .orEmpty()

    /** O que o seletor marca: a escolha ainda não gravada, se for um modelo usável, senão o padrão em vigor. */
    val defaultActiveKey: String get() = defaultPick?.takeIf { pick -> defaultOptions.any { it.key == pick } } ?: currentDefaultKey

    val pickedDefault: UsableModel? get() = defaultOptions.firstOrNull { it.key == defaultActiveKey }

    /** O esforço marcado: o escolhido, se o modelo o tem; senão o do padrão em vigor ou "Médio". */
    val defaultEffort: ModelEffort?
        get() {
            val picked = pickedDefault ?: return null
            effortPick?.takeIf { it in picked.efforts }?.let { return it }
            val wanted = defaultModel?.choice?.effort?.takeIf { defaultActiveKey == currentDefaultKey }
            return preferredEffort(picked.efforts, wanted)
        }

    private val currentRouterKey: String
        get() =
            routerModel
                ?.choice
                ?.takeIf { choice -> routerOptions.any { it.provider == choice.provider && it.model == choice.model } }
                ?.let { providerModelKey(it.provider, it.model) }
                .orEmpty()

    val routerActiveKey: String get() = routerPick?.takeIf { pick -> routerOptions.any { it.key == pick } } ?: currentRouterKey

    val pickedRouter: UsableModel? get() = routerOptions.firstOrNull { it.key == routerActiveKey }

    /** Alguma chave ainda pode mudar sozinha. */
    val pending: Boolean get() = phase == ProvidersPhase.Ready && catalog?.ready == true && providers.any(::providerPending)

    /** Uma gravação (de chave ou de modelo) em andamento: os seletores e os botões ficam desligados. */
    val working: Boolean get() = busy != null || choiceBusy != null
}

/**
 * A tela "Provedores" (Configurações > Provedores), como o `ProvidersScreen.tsx` do web. A chave digitada só existe em
 * [ProvidersUiState.drafts], na memória, até o envio dar certo, o provedor ser apagado, a sessão vencer ou a tela ser
 * deixada. Enquanto há chave "conferindo" e a tela está à vista, a lista é relida a cada segundo; uma leitura começada
 * antes de uma gravação nunca desfaz na tela o que acabou de ser salvo.
 */
@HiltViewModel
class ProvidersViewModel
    @Inject
    constructor(
        private val providers: ProvidersRepository,
        private val vault: VaultRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ProvidersUiState())
        val state: StateFlow<ProvidersUiState> = mutableState.asStateFlow()

        private val polling = PollingLoop(viewModelScope, PROVIDERS_POLL_MS)
        private var visible = false
        private var loaded = false

        /** Sobe a cada leitura e a cada gravação que deu certo: uma leitura mais velha que isso é descartada. */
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

        /** "Tentar de novo" e "Entrar de novo": lê tudo outra vez; a renovação recusada leva ao login, como no Vault. */
        fun retry() {
            mutableState.update { it.copy(phase = ProvidersPhase.Loading) }
            viewModelScope.launch { load() }
        }

        /** A tela está à vista ou não: a releitura só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
        }

        fun search(query: String) {
            mutableState.update { it.copy(query = query) }
        }

        fun type(
            id: String,
            value: String,
        ) {
            val draft = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH))
            mutableState.update { it.copy(drafts = it.drafts + (id to draft), formErrors = it.formErrors - id) }
        }

        /** A pessoa saiu da tela: o que ela digitou e não enviou é esquecido. */
        fun forgetDrafts() {
            mutableState.update { it.copy(drafts = emptyMap()) }
        }

        fun save(id: String) {
            val current = mutableState.value
            val provider = current.providers.firstOrNull { it.id == id }
            if (current.busy != null || provider == null || current.catalog?.ready != true) return
            val problem = providerKeyProblem(current.draft(id), provider.name)
            if (problem != null) {
                mutableState.update { it.copy(formErrors = it.formErrors + (id to problem)) }
                return
            }
            val value = providerKeyValue(current.draft(id))
            mutableState.update {
                it.copy(
                    busy = ProviderBusy(ProviderAction.Save, id),
                    formErrors = it.formErrors - id,
                    announcement = "",
                )
            }
            viewModelScope.launch {
                try {
                    val saved = vault.save(id, value)
                    round++
                    mutableState.update { state ->
                        state
                            .withProvider(id) {
                                it.copy(
                                    current = saved.current,
                                    candidate = saved.candidate,
                                    connected = saved.current?.status == VaultKeyStatus.Valid,
                                )
                            }.copy(
                                drafts = state.drafts - id,
                                announcement = ProvidersTexts.savedAnnouncement(provider.name, provider.current != null),
                            )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: VaultSessionExpiredException) {
                    expire()
                } catch (limit: VaultRateLimitException) {
                    fail(id, ProvidersTexts.rateLimited(vaultWaitLabel(limit.retryAfterSeconds)))
                } catch (_: VaultNotReadyException) {
                    mutableState.update { it.copy(catalog = it.catalog?.copy(ready = false)) }
                    fail(id, ProvidersTexts.NOT_READY_SAVE)
                } catch (_: VaultInvalidKeyException) {
                    fail(id, ProvidersTexts.INVALID_KEY)
                } catch (_: Exception) {
                    fail(id, ProvidersTexts.SAVE_FAILURE)
                } finally {
                    mutableState.update { it.copy(busy = null) }
                    syncPolling()
                }
            }
        }

        fun askDelete(id: String) {
            mutableState.update { it.copy(confirming = id, deleteError = null) }
        }

        fun cancelDelete() {
            mutableState.update { it.copy(confirming = null, deleteError = null) }
        }

        fun delete(id: String) {
            val provider = mutableState.value.providers.firstOrNull { it.id == id }
            if (mutableState.value.busy != null || provider == null) return
            mutableState.update { it.copy(busy = ProviderBusy(ProviderAction.Delete, id), deleteError = null, announcement = "") }
            viewModelScope.launch {
                var reload = false
                try {
                    vault.delete(id)
                    round++
                    mutableState.update { state ->
                        state.withProvider(id) { it.copy(current = null, candidate = null, connected = false) }.copy(
                            drafts = state.drafts - id,
                            formErrors = state.formErrors - id,
                            confirming = null,
                            announcement = ProvidersTexts.deleted(provider.name),
                        )
                    }
                    reload = true
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: VaultSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(deleteError = ProvidersTexts.DELETE_FAILURE) }
                } finally {
                    mutableState.update { it.copy(busy = null) }
                }
                // Apagar a chave pode mudar o estado do padrão e do roteador: lê tudo outra vez.
                if (reload) load() else syncPolling()
            }
        }

        fun pickDefault(key: String) {
            mutableState.update { it.copy(defaultPick = key.ifEmpty { null }, effortPick = null, defaultFormError = null) }
        }

        fun pickEffort(effort: ModelEffort) {
            mutableState.update { it.copy(effortPick = effort) }
        }

        fun pickRouter(key: String) {
            mutableState.update { it.copy(routerPick = key.ifEmpty { null }, routerFormError = null) }
        }

        fun saveDefault() {
            val current = mutableState.value
            if (current.choiceBusy != null) return
            val picked = current.pickedDefault
            val effort = current.defaultEffort
            if (picked == null || effort == null) {
                mutableState.update { it.copy(defaultFormError = ProvidersTexts.DEFAULT_CHOICE_REQUIRED) }
                return
            }
            mutableState.update { it.copy(choiceBusy = ChoiceBusy.Default, defaultFormError = null, announcement = "") }
            viewModelScope.launch {
                try {
                    val saved = providers.setDefaultModel(DefaultChoice(picked.provider, picked.model, effort))
                    round++
                    mutableState.update {
                        it.copy(
                            defaultModel = saved,
                            defaultPick = null,
                            effortPick = null,
                            announcement = ProvidersTexts.defaultSaved(picked.modelName, picked.providerName),
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ProvidersSessionExpiredException) {
                    expire()
                } catch (refused: ProviderChoiceRefusedException) {
                    mutableState.update { it.copy(defaultFormError = defaultSaveProblemText(refused.code)) }
                } catch (_: Exception) {
                    mutableState.update { it.copy(defaultFormError = ProvidersTexts.DEFAULT_SAVE_FAILURE) }
                } finally {
                    mutableState.update { it.copy(choiceBusy = null) }
                    syncPolling()
                }
            }
        }

        fun saveRouter() {
            val current = mutableState.value
            if (current.choiceBusy != null) return
            val picked = current.pickedRouter
            if (picked == null) {
                mutableState.update { it.copy(routerFormError = ProvidersTexts.ROUTER_CHOICE_REQUIRED) }
                return
            }
            mutableState.update { it.copy(choiceBusy = ChoiceBusy.Router, routerFormError = null, announcement = "") }
            viewModelScope.launch {
                try {
                    val saved = providers.setRouterModel(RouterChoice(picked.provider, picked.model))
                    round++
                    mutableState.update {
                        it.copy(routerModel = saved, routerPick = null, announcement = ProvidersTexts.routerSaved(picked.modelName))
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ProvidersSessionExpiredException) {
                    expire()
                } catch (refused: ProviderChoiceRefusedException) {
                    mutableState.update { it.copy(routerFormError = routerSaveProblemText(refused.code)) }
                } catch (_: Exception) {
                    mutableState.update { it.copy(routerFormError = ProvidersTexts.ROUTER_SAVE_FAILURE) }
                } finally {
                    mutableState.update { it.copy(choiceBusy = null) }
                    syncPolling()
                }
            }
        }

        /** "Usar o modelo do app": `DELETE` do modelo do roteador. */
        fun useAppRouterModel() {
            if (mutableState.value.choiceBusy != null) return
            mutableState.update { it.copy(choiceBusy = ChoiceBusy.Clear, routerFormError = null, announcement = "") }
            viewModelScope.launch {
                try {
                    val saved = providers.clearRouterModel()
                    round++
                    mutableState.update { it.copy(routerModel = saved, routerPick = null, announcement = ProvidersTexts.ROUTER_CLEARED) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ProvidersSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(routerFormError = ProvidersTexts.ROUTER_CLEAR_FAILURE) }
                } finally {
                    mutableState.update { it.copy(choiceBusy = null) }
                    syncPolling()
                }
            }
        }

        private fun fail(
            id: String,
            message: String,
        ) {
            mutableState.update { it.copy(formErrors = it.formErrors + (id to message)) }
        }

        private fun expire() {
            mutableState.update { it.copy(phase = ProvidersPhase.Expired, drafts = emptyMap()) }
        }

        private suspend fun load() {
            val started = ++round
            try {
                val read =
                    coroutineScope {
                        val catalog = async { providers.catalog() }
                        val defaults = async { providers.defaultModel() }
                        val router = async { providers.routerModel() }
                        // Ler o uso grátis é um extra: se falhar, a tela dos provedores segue sem a seção.
                        val free = async { providers.freeUsage() }
                        ProvidersRead(catalog.await(), defaults.await(), router.await(), free.await())
                    }
                val (catalog, defaults, router, free) = read
                if (started == round) {
                    mutableState.update { state ->
                        val before = state.catalog
                        val changes =
                            if (loaded &&
                                before != null
                            ) {
                                providerStatusAnnouncements(before.providers, catalog.providers)
                            } else {
                                emptyList()
                            }
                        state.copy(
                            phase = ProvidersPhase.Ready,
                            catalog = catalog,
                            defaultModel = defaults,
                            routerModel = router,
                            freeUsage = free,
                            listError = null,
                            announcement = if (changes.isEmpty()) state.announcement else changes.joinToString(" "),
                        )
                    }
                    loaded = true
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: ProvidersSessionExpiredException) {
                if (started == round) expire()
            } catch (_: Exception) {
                if (started == round) {
                    mutableState.update {
                        // Uma releitura que falha mantém a tela à vista e só avisa.
                        it.copy(
                            phase = if (it.phase == ProvidersPhase.Ready) it.phase else ProvidersPhase.Failed,
                            listError = ProvidersTexts.LIST_FAILURE,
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

/** O que uma leitura da tela traz: o catálogo, os dois modelos e o uso grátis (`null` quando não deu para ler). */
private data class ProvidersRead(
    val catalog: ProvidersCatalog,
    val defaults: DefaultModel,
    val router: RouterModel,
    val free: FreeUsage?,
)

private fun ProvidersUiState.withProvider(
    id: String,
    change: (Provider) -> Provider,
): ProvidersUiState = copy(catalog = catalog?.copy(providers = catalog.providers.map { if (it.id == id) change(it) else it }))
