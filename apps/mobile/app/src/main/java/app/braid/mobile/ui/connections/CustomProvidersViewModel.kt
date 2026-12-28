package app.braid.mobile.ui.connections

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.connections.CustomProvider
import app.braid.mobile.domain.connections.CustomProviderDraft
import app.braid.mobile.domain.connections.CustomProviderProblem
import app.braid.mobile.domain.connections.CustomProviderRefusedException
import app.braid.mobile.domain.connections.CustomProviderTexts
import app.braid.mobile.domain.connections.CustomProvidersRepository
import app.braid.mobile.domain.connections.DraftModel
import app.braid.mobile.domain.connections.MAX_CUSTOM_PROVIDERS
import app.braid.mobile.domain.connections.MAX_CUSTOM_PROVIDER_MODELS
import app.braid.mobile.domain.connections.asDraft
import app.braid.mobile.domain.connections.asProvider
import app.braid.mobile.domain.connections.customProviderFailure
import app.braid.mobile.domain.connections.draftInput
import app.braid.mobile.domain.connections.draftProblem
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.providers.pendingCheck
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VAULT_POLL_MS
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.ui.providers.KeyForm
import app.braid.mobile.ui.providers.keySaveFailure
import app.braid.mobile.ui.secret.SecretDraft
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.Collator
import java.util.Locale
import javax.inject.Inject

/** O formulário de um provedor: o de adicionar, ou o do que está aberto na lista ([id]). */
@Immutable
data class CustomProviderForm(
    val id: String? = null,
    val draft: CustomProviderDraft = CustomProviderDraft(),
    /** Só ao adicionar; a chave de um provedor salvo se troca no campo dela. */
    val key: SecretDraft = SecretDraft(""),
    val saving: Boolean = false,
    val problem: CustomProviderProblem? = null,
    /** Sobe a cada recusa: o foco vai ao campo com o problema. */
    val refusals: Int = 0,
) {
    val editing: Boolean get() = id != null

    fun refused(why: CustomProviderProblem) = copy(saving = false, problem = why, refusals = refusals + 1)
}

/** A confirmação de remover um provedor. */
data class CustomProviderRemoval(
    val provider: CustomProvider,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

@Immutable
data class CustomProvidersUiState(
    /** Em ordem de nome; nulo até a primeira leitura. */
    val providers: List<CustomProvider>? = null,
    /** Sem o par do vault nenhuma chave pode ser salva. */
    val canSave: Boolean = true,
    val failed: Boolean = false,
    /** O formulário de adicionar, quando aberto. */
    val adding: CustomProviderForm? = null,
    /** O formulário do provedor aberto na lista: um de cada vez. */
    val editing: CustomProviderForm? = null,
    /** O campo da chave do provedor aberto. */
    val keyForm: KeyForm = KeyForm(""),
    /** O provedor cuja chave este campo mandou: só então ele fala da resposta. */
    val sent: String? = null,
    val notice: ConnectionsNotice? = null,
    val removal: CustomProviderRemoval? = null,
) {
    val open: String? get() = editing?.id
    val canAdd: Boolean get() = providers != null && adding == null && providers.size < MAX_CUSTOM_PROVIDERS
}

private val NAME_ORDER: Collator = Collator.getInstance(Locale.forLanguageTag("pt-BR"))

/** O que o seletor de modelos oferece por causa deles. */
private fun offered(providers: List<CustomProvider>?) = providers?.filter { it.connected }?.map { Triple(it.id, it.name, it.models) }

/**
 * Os outros provedores de Conexões (ADR 0098), como o `useCustomProviders` e a seção do web: adicionar com o endereço e a chave, trocar
 * a chave, mudar o nome e os modelos, e remover. Não depende da chave do Composio. Enquanto uma chave confere, com a tela à vista, a
 * lista é relida.
 */
@HiltViewModel
class CustomProvidersViewModel
    @Inject
    constructor(
        private val repository: CustomProvidersRepository,
        private val vault: VaultRepository,
        private val models: ModelSelector,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(CustomProvidersUiState())
        val state: StateFlow<CustomProvidersUiState> = mutableState.asStateFlow()

        private val polling = PollingLoop(viewModelScope, VAULT_POLL_MS)
        private var visible = false

        /** A vez da leitura: o que acabou de ser gravado vale mais que uma releitura começada antes. */
        private var round = 0

        /**
         * À vista, relê a lista; fora dela, para de perguntar e esquece as chaves digitadas. O resto do formulário fica: a pessoa
         * sai do app justamente para copiar o endereço, o modelo ou a chave.
         */
        fun setVisible(value: Boolean) {
            visible = value
            if (value) {
                load()
            } else {
                mutableState.update {
                    it.copy(adding = it.adding?.copy(key = SecretDraft("")), keyForm = it.keyForm.copy(draft = SecretDraft("")))
                }
            }
            syncPolling()
        }

        fun load() {
            viewModelScope.launch { read() }
        }

        fun startAdding() {
            mutableState.update { it.copy(adding = CustomProviderForm(), notice = null) }
        }

        fun cancelAdding() {
            mutableState.update { if (it.adding?.saving == true) it else it.copy(adding = null) }
        }

        /** "Editar" e "Fechar": abre um provedor da lista, ou fecha o aberto. */
        fun toggle(provider: CustomProvider) {
            mutableState.update { if (it.open == provider.id) it.copy(editing = null) else it.opened(provider) }
        }

        fun setName(
            id: String?,
            value: String,
        ) = edit(id) { it.copy(name = value) }

        fun setAddress(value: String) = edit(null) { it.copy(address = value) }

        fun setModel(
            id: String?,
            model: DraftModel,
        ) = edit(id) { draft -> draft.copy(models = draft.models.map { if (it.row == model.row) model else it }) }

        fun addModel(id: String?) =
            edit(id) { draft ->
                if (draft.models.size >= MAX_CUSTOM_PROVIDER_MODELS) return@edit draft
                draft.copy(models = draft.models + DraftModel(row = draft.models.maxOf { it.row } + 1))
            }

        fun removeModel(
            id: String?,
            row: Int,
        ) = edit(id) { draft -> if (draft.models.size == 1) draft else draft.copy(models = draft.models.filter { it.row != row }) }

        /** A chave do provedor novo. */
        fun setKey(value: String) = form(null) { it.copy(key = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH)), problem = null) }

        fun submit(id: String?) {
            val current = mutableState.value.formOf(id) ?: return
            if (current.saving) return
            val key = current.key.value.trim()
            draftProblem(current.draft, key, current.editing)?.let { problem -> return form(id) { it.refused(problem) } }
            form(id) { it.copy(saving = true, problem = null) }
            mutableState.update { it.copy(notice = null) }
            viewModelScope.launch {
                try {
                    if (id == null) create(current.draft, key) else update(id, current.draft)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (refused: CustomProviderRefusedException) {
                    form(id) { it.refused(customProviderFailure(refused.code)) }
                } catch (_: Exception) {
                    form(id) { it.refused(customProviderFailure(null)) }
                }
                syncPolling()
            }
        }

        fun typeKey(value: String) {
            mutableState.update {
                it.copy(keyForm = it.keyForm.copy(draft = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH)), problem = null))
            }
        }

        /** Salva a chave digitada no provedor aberto. */
        fun saveKey() {
            val current = mutableState.value
            val provider = current.providers?.firstOrNull { it.id == current.open } ?: return
            val value =
                current.keyForm.draft.value
                    .trim()
            if (current.keyForm.saving || !current.canSave || value.length < VAULT_KEY_MIN_LENGTH) return
            mutableState.update { it.copy(keyForm = it.keyForm.copy(saving = true, problem = null)) }
            viewModelScope.launch {
                val problem = sendKey(provider, value)
                mutableState.update {
                    when {
                        // A resposta chegou com outro provedor aberto: o campo dele não fala desta chave.
                        it.keyForm.provider != provider.id -> it
                        problem != null -> it.copy(keyForm = it.keyForm.copy(saving = false, problem = problem))
                        else -> it.copy(keyForm = KeyForm(provider.id), sent = provider.id, notice = null)
                    }
                }
                syncPolling()
            }
        }

        fun askRemove() {
            mutableState.update { state ->
                state.copy(removal = state.providers?.firstOrNull { it.id == state.open }?.let(::CustomProviderRemoval))
            }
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
                    repository.remove(removal.provider.id)
                    publish(
                        mutableState.value.providers
                            .orEmpty()
                            .filter { it.id != removal.provider.id },
                    )
                    mutableState.update {
                        it.copy(
                            removal = null,
                            editing = it.editing?.takeIf { form -> form.id != removal.provider.id },
                            notice = ConnectionsNotice(CustomProviderTexts.removed(removal.provider.name), ok = true),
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

        private suspend fun create(
            draft: CustomProviderDraft,
            key: String,
        ) {
            val created = repository.create(draftInput(draft), draft.address.trim())
            put(created)
            val problem = sendKey(created, key)
            // O provedor já existe: a chave que faltou se cola na linha dele, sem preencher tudo de novo.
            mutableState.update {
                if (problem == null) {
                    it.copy(adding = null)
                } else {
                    it.opened(created).copy(
                        adding = null,
                        notice = ConnectionsNotice(CustomProviderTexts.keyNotSaved(created.name, problem), ok = false),
                    )
                }
            }
        }

        private suspend fun update(
            id: String,
            draft: CustomProviderDraft,
        ) {
            val saved = repository.update(id, draftInput(draft))
            put(saved)
            mutableState.update {
                it.copy(
                    editing = it.editing?.takeIf { form -> form.id != id },
                    notice = ConnectionsNotice(CustomProviderTexts.saved(saved.name), ok = true),
                )
            }
        }

        /** Manda a chave ao vault, com o id do provedor; devolve o que dizer quando não deu para salvar. */
        private suspend fun sendKey(
            provider: CustomProvider,
            value: String,
        ): String? =
            try {
                val saved = vault.save(provider.id, value)
                put(provider.copy(current = saved.current, candidate = saved.candidate))
                null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                keySaveFailure(failure)
            }

        private fun put(saved: CustomProvider) {
            val others =
                mutableState.value.providers
                    .orEmpty()
                    .filter { it.id != saved.id }
            publish((others + saved).sortedWith { left, right -> NAME_ORDER.compare(left.name, right.name) })
        }

        /** A lista gravada ou relida. Se mudou o que o chat oferece, o seletor de modelos lê as opções de novo. */
        private fun publish(next: List<CustomProvider>) {
            round++
            val before = offered(mutableState.value.providers)
            mutableState.update { it.copy(providers = next, failed = false) }
            if (before != null && before != offered(next)) viewModelScope.launch { models.reload() }
        }

        private suspend fun read() {
            val started = ++round
            try {
                val overview = repository.list()
                if (started != round) return
                publish(overview.providers)
                mutableState.update { it.copy(canSave = overview.ready) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (started == round) mutableState.update { it.copy(failed = true) }
            }
            syncPolling()
        }

        private fun CustomProvidersUiState.opened(provider: CustomProvider) =
            copy(editing = CustomProviderForm(provider.id, provider.asDraft()), keyForm = KeyForm(provider.id))

        private fun CustomProvidersUiState.formOf(id: String?) = if (id == null) adding else editing?.takeIf { it.id == id }

        private fun form(
            id: String?,
            change: (CustomProviderForm) -> CustomProviderForm,
        ) = mutableState.update { state ->
            val next = change(state.formOf(id) ?: return@update state)
            if (id == null) state.copy(adding = next) else state.copy(editing = next)
        }

        private fun edit(
            id: String?,
            change: (CustomProviderDraft) -> CustomProviderDraft,
        ) = form(id) { it.copy(draft = change(it.draft), problem = null) }

        private fun syncPolling() {
            polling.sync(
                active = {
                    visible &&
                        pendingCheck(
                            mutableState.value.providers
                                .orEmpty()
                                .map(CustomProvider::asProvider),
                        )
                },
            ) { read() }
        }
    }
