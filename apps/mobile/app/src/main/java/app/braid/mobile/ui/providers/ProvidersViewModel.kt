package app.braid.mobile.ui.providers

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.machines.ComputerModel
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.MACHINES_BUSY_POLL_MS
import app.braid.mobile.domain.machines.MACHINES_POLL_MS
import app.braid.mobile.domain.machines.MAX_OLLAMA_QUERY
import app.braid.mobile.domain.machines.MachineNotFoundException
import app.braid.mobile.domain.machines.MachineTexts
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.machines.MachinesSessionExpiredException
import app.braid.mobile.domain.machines.ModelDoesNotFitException
import app.braid.mobile.domain.machines.ModelLimitReachedException
import app.braid.mobile.domain.machines.ModelNotOnMachineException
import app.braid.mobile.domain.machines.ModelRequestAction
import app.braid.mobile.domain.machines.OLLAMA_TYPING_MS
import app.braid.mobile.domain.machines.OllamaRefusedException
import app.braid.mobile.domain.machines.OllamaVersion
import app.braid.mobile.domain.machines.isCatalogModel
import app.braid.mobile.domain.machines.ollamaWords
import app.braid.mobile.domain.machines.searchesOllama
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.providers.CustomApiDraft
import app.braid.mobile.domain.providers.CustomApiInput
import app.braid.mobile.domain.providers.CustomApiRefusedException
import app.braid.mobile.domain.providers.CustomApiTexts
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.PROVIDERS_POLL_MS
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.customApiDraft
import app.braid.mobile.domain.providers.customApiFailure
import app.braid.mobile.domain.providers.customApiInput
import app.braid.mobile.domain.providers.customApiProblem
import app.braid.mobile.domain.providers.customApiProvider
import app.braid.mobile.domain.providers.pageTools
import app.braid.mobile.domain.providers.pendingCheck
import app.braid.mobile.domain.providers.serviceList
import app.braid.mobile.domain.providers.serviceNews
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultNotReadyException
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.domain.vault.VaultSessionExpiredException
import app.braid.mobile.ui.secret.SecretDraft
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** O `code` com que o Ollama diz que não tem mais o modelo pedido. */
private const val OLLAMA_NOT_FOUND = "ollama_model_not_found"

/**
 * A página "Provedores" (spec #509), como o `providers-screen.tsx` do web: os serviços ligados, todos os que dá para ligar, as
 * ferramentas dos agentes, os computadores e a busca. É aqui que se salva, troca e remove a chave (o Vault só a mostra); o campo
 * fica à vista na linha aberta. Enquanto há chave conferindo e a página está à vista, a lista é relida a cada segundo; uma
 * leitura começada antes de uma gravação nunca desfaz na tela o que acabou de ser salvo.
 */
@HiltViewModel
class ProvidersViewModel
    @Inject
    constructor(
        private val providers: ProvidersRepository,
        private val vault: VaultRepository,
        private val selector: ModelSelector,
        private val machines: MachinesRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ProvidersUiState(selector = selector.state.value))
        val state: StateFlow<ProvidersUiState> = mutableState.asStateFlow()

        private val polling = PollingLoop(viewModelScope, PROVIDERS_POLL_MS)
        private val machinesPolling = PollingLoop(viewModelScope, MACHINES_POLL_MS)

        /** Com um modelo baixando ou um pedido esperando o computador, os computadores se relêem mais depressa. */
        private val busyMachinesPolling = PollingLoop(viewModelScope, MACHINES_BUSY_POLL_MS)
        private var visible = false
        private var left = false

        /** A busca no Ollama que espera a pessoa parar de digitar, e a leitura das versões da família aberta. */
        private var ollamaJob: Job? = null
        private var versionsJob: Job? = null

        /** Sobe a cada leitura e a cada gravação que deu certo: uma leitura mais velha que isso é descartada. */
        private var round = 0

        /** Sobe a cada leitura dos computadores e a cada remoção: uma leitura começada antes de uma remoção não a desfaz. */
        private var machinesRound = 0

        init {
            viewModelScope.launch { selector.state.collect { read -> mutableState.update { it.copy(selector = read) } } }
            viewModelScope.launch { load() }
            viewModelScope.launch { loadMachines() }
            viewModelScope.launch {
                selector.reload()
                mutableState.update { it.copy(optionsRead = true) }
            }
        }

        /** A página está à vista ou não: a conferência só anda com ela à vista, e voltar a ela relê o que pode ter mudado. */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) {
                left = true
            } else if (left && mutableState.value.loaded) {
                left = false
                viewModelScope.launch { readAll() }
                viewModelScope.launch { loadMachines() }
            }
            syncPolling()
            syncMachinesPolling()
        }

        /** O puxar para atualizar. */
        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            viewModelScope.launch {
                coroutineScope {
                    launch { readAll() }
                    launch { loadMachines() }
                }
                mutableState.update { it.copy(refreshing = false) }
            }
        }

        /** "Tentar de novo" da seção dos computadores: só ela volta a carregar, o resto da página segue. */
        fun retryMachines() {
            mutableState.update { it.copy(machines = MachinesState.Loading) }
            viewModelScope.launch { loadMachines() }
        }

        /** "Remover" de um computador: pede a confirmação. */
        fun askRemoveMachine(id: String) {
            val machine = mutableState.value.computers.firstOrNull { it.id == id } ?: return
            mutableState.update { it.copy(machineRemoval = MachineRemoval(machine), announcement = "") }
        }

        /** Cancelar fecha a confirmação e o foco volta ao botão de onde ela saiu. */
        fun cancelRemoveMachine() {
            val removal = mutableState.value.machineRemoval ?: return
            if (removal.busy) return
            mutableState.update { it.copy(machineRemoval = null, machineFocus = MachineFocus.Remove(removal.machine.id)) }
        }

        fun removeMachine() {
            val removal = mutableState.value.machineRemoval ?: return
            if (removal.busy) return
            val machine = removal.machine
            mutableState.update { it.copy(machineRemoval = removal.copy(busy = true, failed = false)) }
            viewModelScope.launch {
                try {
                    machines.remove(machine.id)
                    machinesRound++
                    mutableState.update {
                        val current = it.machines
                        it.copy(
                            machines =
                                if (current is MachinesState.Ready) {
                                    current.copy(machines = current.machines.filter { entry -> entry.id != machine.id })
                                } else {
                                    current
                                },
                            machineRemoval = null,
                            announcement = MachineTexts.removed(machine.name),
                            // O botão saiu junto com a linha: o foco vai para o título da seção.
                            machineFocus = MachineFocus.Title,
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: MachinesSessionExpiredException) {
                    expire()
                } catch (_: MachineNotFoundException) {
                    // Já tinha saído: a lista se corrige e não há o que repetir.
                    mutableState.update { it.copy(machineRemoval = null) }
                    loadMachines()
                } catch (_: Exception) {
                    mutableState.update { it.copy(machineRemoval = removal.copy(busy = false, failed = true)) }
                }
            }
        }

        fun machineFocused() {
            mutableState.update { it.copy(machineFocus = null) }
        }

        /**
         * "Baixar", "Parar" e "Cancelar" de um modelo do computador (ticket #533): pede de longe, ao computador, que baixe ou pare.
         * O computador lê o pedido no próximo relato dele; o desfecho é o estado que ele relatar, nunca um palpite daqui.
         */
        fun requestModel(model: ComputerModel) {
            act(model, model.action?.kind ?: return)
        }

        /** O botão de lixeira de um modelo: excluir o arquivo do computador (com confirmação) ou tirar da lista o que veio do Ollama. */
        fun discardModel(model: ComputerModel) {
            act(model, model.discard?.kind ?: return)
        }

        private fun act(
            model: ComputerModel,
            action: ModelRequestAction,
        ) {
            val key = model.key
            if (key in mutableState.value.sending) return
            // O catálogo é de computador nenhum: o web abre a instalação do programa, que o celular não faz. Só diz onde instalar.
            if (isCatalogModel(model)) {
                mutableState.update {
                    it.copy(
                        modelErrors = it.modelErrors + (key to ComputerModelTexts.INSTALL_ELSEWHERE),
                        announcement = "",
                    )
                }
                return
            }
            // Excluir um modelo pronto tira gigabytes do computador: pede a confirmação antes.
            if (action == ModelRequestAction.Delete && model.ready) {
                mutableState.update { it.copy(modelRemoval = ModelRemoval(model), announcement = "") }
                return
            }
            viewModelScope.launch { ask(model.machineId, model.id, model.name, action, focus = key) }
        }

        /** A confirmação de excluir um modelo pronto: só agora o pedido vai ao computador. */
        fun confirmRemoveModel() {
            val removal = mutableState.value.modelRemoval ?: return
            if (removal.busy) return
            val model = removal.model
            mutableState.update { it.copy(modelRemoval = removal.copy(busy = true, failed = false)) }
            viewModelScope.launch {
                val sent = ask(model.machineId, model.id, model.name, ModelRequestAction.Delete, focus = model.key)
                mutableState.update {
                    it.copy(
                        modelRemoval =
                            if (sent ||
                                it.phase == ProvidersPhase.Expired
                            ) {
                                null
                            } else {
                                removal.copy(busy = false, failed = true)
                            },
                    )
                }
            }
        }

        /** Cancelar fecha a confirmação e o foco volta à lixeira de onde ela saiu. */
        fun cancelRemoveModel() {
            val removal = mutableState.value.modelRemoval ?: return
            if (removal.busy) return
            mutableState.update { it.copy(modelRemoval = null, discardFocus = removal.model.key) }
        }

        fun discardFocused() {
            mutableState.update { it.copy(discardFocus = null) }
        }

        /**
         * Pede ao computador, de longe, e devolve se o pedido foi aceito. [focus] é o modelo da lista que recebe o foco depois: o
         * botão que tomou o lugar do que pediu, ou a linha dele.
         */
        private suspend fun ask(
            machineId: String,
            modelId: String,
            name: String,
            action: ModelRequestAction,
            focus: String?,
        ): Boolean {
            val key = "$machineId|$modelId"
            mutableState.update {
                it.copy(sending = it.sending + key, modelErrors = it.modelErrors - key, announcement = "")
            }
            var accepted = false
            try {
                val machine = machines.requestModel(machineId, modelId, action)
                machinesRound++
                accepted = true
                mutableState.update {
                    val current = it.machines
                    it.copy(
                        machines =
                            if (current is MachinesState.Ready) {
                                current.copy(machines = current.machines.map { entry -> if (entry.id == machine.id) machine else entry })
                            } else {
                                current
                            },
                        now = clock.now(),
                        announcement =
                            when (action) {
                                ModelRequestAction.Download -> ComputerModelTexts.requested(name)
                                ModelRequestAction.Stop -> ComputerModelTexts.stopRequested(name)
                                ModelRequestAction.Delete -> ComputerModelTexts.deleteRequested(name)
                            },
                        modelFocus = focus ?: it.modelFocus,
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: MachinesSessionExpiredException) {
                expire()
            } catch (_: ModelNotOnMachineException) {
                // O computador mudou de lista: a lista de agora é a que vale.
                failRequest(key, ComputerModelTexts.REQUEST_GONE)
                loadMachines()
            } catch (_: ModelDoesNotFitException) {
                failRequest(key, ComputerModelTexts.REQUEST_DOES_NOT_FIT)
                loadMachines()
            } catch (_: ModelLimitReachedException) {
                failRequest(key, ComputerModelTexts.REQUEST_LIMIT)
            } catch (refused: OllamaRefusedException) {
                failRequest(key, ComputerModelTexts.ollamaError(refused.code))
                if (refused.code == OLLAMA_NOT_FOUND) loadMachines()
            } catch (_: Exception) {
                failRequest(key, ComputerModelTexts.REQUEST_FAILED)
            } finally {
                mutableState.update { it.copy(sending = it.sending - key) }
            }
            syncMachinesPolling()
            return accepted
        }

        /** O texto do campo da busca no Ollama; com [MIN_OLLAMA_QUERY] letras ou mais a busca sai quando a pessoa para de digitar. */
        fun searchOllama(text: String) {
            val query = text.take(MAX_OLLAMA_QUERY)
            ollamaJob?.cancel()
            versionsJob?.cancel()
            val reads = searchesOllama(query)
            mutableState.update {
                it.copy(ollama = it.ollama.copy(query = query, found = OllamaRead.Loading.takeIf { reads }, open = null))
            }
            if (!reads) return
            val words = ollamaWords(query)
            ollamaJob =
                viewModelScope.launch {
                    delay(OLLAMA_TYPING_MS)
                    val found = readOllama { machines.searchOllama(words) } ?: return@launch
                    mutableState.update { it.copy(ollama = it.ollama.copy(found = found)) }
                }
        }

        /** Abre as versões de uma família (e fecha a que estava aberta); fechar a aberta a fecha. */
        fun toggleOllamaFamily(name: String) {
            versionsJob?.cancel()
            if (mutableState.value.ollama.open
                    ?.name == name
            ) {
                mutableState.update { it.copy(ollama = it.ollama.copy(open = null)) }
                return
            }
            mutableState.update { it.copy(ollama = it.ollama.copy(open = OllamaFamily(name))) }
            versionsJob =
                viewModelScope.launch {
                    val versions = readOllama { machines.ollamaTags(name) } ?: return@launch
                    mutableState.update {
                        val open = it.ollama.open?.takeIf { family -> family.name == name } ?: return@update it
                        it.copy(ollama = it.ollama.copy(open = open.copy(versions = versions)))
                    }
                }
        }

        /** "Mostrar as outras N versões". */
        fun showAllOllamaVersions() {
            mutableState.update { it.copy(ollama = it.ollama.copy(open = it.ollama.open?.copy(all = true))) }
        }

        /** Com mais de um computador, em qual baixar. */
        fun chooseOllamaTarget(machineId: String) {
            mutableState.update { it.copy(ollama = it.ollama.copy(target = machineId)) }
        }

        /** "Baixar" de uma versão achada no Ollama, no computador escolhido; sem computador nenhum só diz onde instalar o programa. */
        fun downloadOllama(version: OllamaVersion) {
            val target = mutableState.value.ollamaTarget
            if (target == null) {
                mutableState.update { it.copy(modelErrors = it.modelErrors + ("|${version.id}" to ComputerModelTexts.INSTALL_ELSEWHERE)) }
                return
            }
            if ("${target.machineId}|${version.id}" in mutableState.value.sending) return
            viewModelScope.launch { ask(target.machineId, version.id, version.name, ModelRequestAction.Download, focus = null) }
        }

        /** Uma leitura do Ollama; nula quando a sessão acabou (a página já foi para o login). */
        private suspend fun <T> readOllama(block: suspend () -> T): OllamaRead<T>? =
            try {
                OllamaRead.Ready(block())
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: MachinesSessionExpiredException) {
                expire()
                null
            } catch (refused: OllamaRefusedException) {
                OllamaRead.Failed(ComputerModelTexts.ollamaReadError(refused.code))
            } catch (_: Exception) {
                OllamaRead.Failed(ComputerModelTexts.ollamaReadError(null))
            }

        fun modelFocused() {
            mutableState.update { it.copy(modelFocus = null) }
        }

        private fun failRequest(
            key: String,
            message: String,
        ) {
            mutableState.update { it.copy(modelErrors = it.modelErrors + (key to message)) }
        }

        /** "Tentar de novo" e "Entrar de novo": lê tudo outra vez; a renovação recusada leva ao login, como no Vault. */
        fun retry() {
            mutableState.update { it.copy(phase = ProvidersPhase.Loading) }
            viewModelScope.launch { readAll() }
            viewModelScope.launch { loadMachines() }
        }

        fun search(query: String) {
            mutableState.update { it.copy(query = query) }
            val only = mutableState.value.results.singleOrNull()
            show(only?.let { OpenRow(it.id, it.connected) })
        }

        /** O "buscar" do teclado abre o primeiro resultado. */
        fun openFirstResult() {
            val current = mutableState.value
            val first = current.results.firstOrNull() ?: return
            if (current.open?.id != first.id) show(OpenRow(first.id, first.connected))
        }

        fun toggle(id: String) {
            val current = mutableState.value
            val service = current.services.firstOrNull { it.id == id } ?: return
            show(if (current.open?.id == id) null else OpenRow(id, service.connected))
        }

        fun focused() {
            mutableState.update { it.copy(focusRow = null) }
        }

        /** Sair da página apaga o que foi digitado sem enviar e fecha o que estava por cima. */
        fun leave() {
            closeOllama()
            mutableState.update {
                it.copy(
                    forms = emptyMap(),
                    sent = null,
                    removal = null,
                    machineRemoval = null,
                    modelRemoval = null,
                    apiForm = null,
                    apiRemoval = null,
                    ollama = OllamaSearch(),
                )
            }
        }

        /** O que se digita num campo de chave; cada via do serviço aberto tem o seu. */
        fun type(
            provider: String,
            value: String,
        ) {
            mutableState.update {
                val form = it.forms[provider] ?: KeyForm(provider)
                it.copy(forms = it.forms + (provider to form.copy(draft = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH)), problem = null)))
            }
        }

        fun save(provider: String) {
            val current = mutableState.value
            val form = current.forms[provider] ?: return
            val value = form.draft.value.trim()
            if (form.saving || value.length < VAULT_KEY_MIN_LENGTH || current.catalog?.ready != true) return
            mutableState.update { it.copy(forms = it.forms + (provider to form.copy(saving = true, problem = null)), announcement = "") }
            viewModelScope.launch {
                try {
                    val saved = vault.save(provider, value)
                    round++
                    mutableState.update {
                        // Fechada no meio do envio, a linha não volta: o campo some com ela.
                        if (provider in it.forms) it.copy(forms = it.forms + (provider to KeyForm(provider)), sent = provider) else it
                    }
                    patch(provider) {
                        it.copy(
                            current = saved.current,
                            candidate = saved.candidate,
                            connected = saved.current?.status == VaultKeyStatus.Valid,
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: VaultSessionExpiredException) {
                    expire()
                } catch (failure: Exception) {
                    if (failure is VaultNotReadyException) mutableState.update { it.copy(catalog = it.catalog?.copy(ready = false)) }
                    fail(provider, keySaveFailure(failure))
                }
                syncPolling()
            }
        }

        fun askRemove(
            provider: String,
            way: KeyWay,
        ) {
            val service = mutableState.value.services.firstOrNull { row -> row.providers.any { it.id == provider } } ?: return
            val of = if (way == KeyWay.Plan) ProvidersTexts.PLAN_ACTION_OF else service.of
            mutableState.update { it.copy(removal = KeyRemoval(provider, of)) }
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
                    round++
                    mutableState.update {
                        val row = it.services.firstOrNull { service -> service.providers.any { p -> p.id == removal.provider } }
                        it.copy(removal = null, sent = null, announcement = ProvidersTexts.removed(removal.of), focusRow = row?.id)
                    }
                    patch(removal.provider) { it.copy(current = null, candidate = null, connected = false) }
                    // Sem a chave, o padrão, o saldo e o que o chat oferece podem ser outros.
                    readAll()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: VaultSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(removal = removal.copy(failed = true)) }
                }
            }
        }

        /** "Adicionar API": o cadastro abre no lugar do botão e a linha aberta fecha. */
        fun addApi() {
            show(null)
            mutableState.update { it.copy(apiForm = CustomApiForm(null, CustomApiDraft()), announcement = "") }
        }

        fun editApi(id: String) {
            val provider = mutableState.value.providers.firstOrNull { it.id == id } ?: return
            val config = provider.custom ?: return
            mutableState.update { it.copy(apiForm = CustomApiForm(id, customApiDraft(provider.name, config)), announcement = "") }
        }

        fun cancelApi() {
            val form = mutableState.value.apiForm ?: return
            if (form.saving) return
            mutableState.update {
                it.copy(apiForm = null, apiFocus = form.id?.let { id -> CustomApiFocus.Edit(id) } ?: CustomApiFocus.Add)
            }
        }

        fun changeApi(draft: CustomApiDraft) = editForm { it.copy(draft = draft) }

        fun typeApiKey(value: String) = editForm { it.copy(key = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH))) }

        /** O que se digita apaga o aviso anterior; enquanto salva, nada muda. */
        private fun editForm(change: (CustomApiForm) -> CustomApiForm) {
            mutableState.update {
                val form = it.apiForm
                if (form == null || form.saving) it else it.copy(apiForm = change(form).copy(problem = null, failure = null))
            }
        }

        fun saveApi() {
            val form = mutableState.value.apiForm ?: return
            if (form.saving) return
            val problem = customApiProblem(form.draft, form.key.value, form.creating)
            if (problem != null) {
                mutableState.update { it.copy(apiForm = form.copy(problem = problem, failure = null)) }
                return
            }
            mutableState.update { it.copy(apiForm = form.copy(saving = true, problem = null, failure = null), announcement = "") }
            viewModelScope.launch {
                try {
                    val input = customApiInput(form.draft)
                    if (form.id == null) createApi(form, input) else updateApi(form.id, input)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ProvidersSessionExpiredException) {
                    expire()
                } catch (failure: Exception) {
                    val message = customApiFailure(failure as? CustomApiRefusedException)
                    mutableState.update { it.copy(apiForm = it.apiForm?.copy(saving = false, failure = message)) }
                }
            }
        }

        /** O cadastro vale mesmo se a chave falhar: ela vai pelo formulário da linha, que diz o que houve com ela. */
        private suspend fun createApi(
            form: CustomApiForm,
            input: CustomApiInput,
        ) {
            val saved = providers.createCustomApi(input, form.draft.baseUrl.trim())
            round++
            val before = mutableState.value.catalog ?: return
            apply(before, before.copy(providers = before.providers + customApiProvider(saved)))
            val key = form.key.value.trim()
            mutableState.update {
                it.copy(
                    apiForm = null,
                    open = OpenRow(saved.id, connected = false),
                    forms = if (key.isEmpty()) emptyMap() else mapOf(saved.id to KeyForm(saved.id, SecretDraft(key))),
                    sent = null,
                    focusRow = saved.id,
                )
            }
            if (key.isNotEmpty()) save(saved.id)
            mutableState.update { it.copy(announcement = CustomApiTexts.added(saved.name)) }
            if (key.isEmpty()) load()
        }

        private suspend fun updateApi(
            id: String,
            input: CustomApiInput,
        ) {
            val saved = providers.updateCustomApi(id, input)
            round++
            patch(id) { customApiProvider(saved, it) }
            mutableState.update {
                it.copy(apiForm = null, announcement = CustomApiTexts.saved(saved.name), apiFocus = CustomApiFocus.Edit(id))
            }
            // Os modelos mudaram também no seletor, e a chave que não passava volta a ser conferida.
            readAll()
        }

        fun askRemoveApi(id: String) {
            val provider = mutableState.value.providers.firstOrNull { it.id == id && it.custom != null } ?: return
            mutableState.update { it.copy(apiRemoval = CustomApiRemoval(id, provider.name), announcement = "") }
        }

        fun cancelRemoveApi() {
            val removal = mutableState.value.apiRemoval ?: return
            if (removal.busy) return
            mutableState.update { it.copy(apiRemoval = null, apiFocus = CustomApiFocus.Remove(removal.id)) }
        }

        fun removeApi() {
            val removal = mutableState.value.apiRemoval ?: return
            if (removal.busy) return
            mutableState.update { it.copy(apiRemoval = removal.copy(busy = true, failed = false)) }
            viewModelScope.launch {
                try {
                    try {
                        providers.removeCustomApi(removal.id)
                    } catch (refused: CustomApiRefusedException) {
                        // Já tinha saído (outro aparelho): a lista se corrige do mesmo jeito.
                        if (refused.reason != CustomApiRefusedException.Reason.Gone) throw refused
                    }
                    round++
                    val before = mutableState.value.catalog
                    if (before != null) apply(before, before.copy(providers = before.providers.filter { it.id != removal.id }))
                    show(null)
                    mutableState.update {
                        it.copy(
                            apiRemoval = null,
                            announcement = CustomApiTexts.removed(removal.name),
                            // A linha saiu inteira: o foco vai para "Adicionar API", que a busca esconde.
                            apiFocus = if (it.searching) null else CustomApiFocus.Add,
                        )
                    }
                    readAll()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ProvidersSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(apiRemoval = removal.copy(failed = true)) }
                }
            }
        }

        fun apiFocused() {
            mutableState.update { it.copy(apiFocus = null) }
        }

        /** Abrir ou fechar uma linha descarta o formulário e a confirmação. */
        private fun show(row: OpenRow?) {
            closeOllama()
            mutableState.update {
                it.copy(open = row, forms = emptyMap(), sent = null, removal = null, apiForm = null, ollama = OllamaSearch())
            }
        }

        /** A busca no Ollama é da linha aberta: fechada a linha, a busca e a leitura das versões param. */
        private fun closeOllama() {
            ollamaJob?.cancel()
            versionsJob?.cancel()
        }

        private fun fail(
            id: String,
            message: String,
        ) {
            mutableState.update {
                val form = it.forms[id]
                if (form != null && form.saving) it.copy(forms = it.forms + (id to form.copy(saving = false, problem = message))) else it
            }
        }

        private fun expire() {
            mutableState.update {
                it.copy(
                    phase = ProvidersPhase.Expired,
                    forms = emptyMap(),
                    sent = null,
                    removal = null,
                    machineRemoval = null,
                    apiForm = null,
                    apiRemoval = null,
                    modelRemoval = null,
                )
            }
            syncMachinesPolling()
        }

        private suspend fun readAll() {
            load()
            selector.reload()
        }

        private suspend fun load() {
            val started = ++round
            try {
                // As duas leituras são obrigatórias: as ferramentas dos agentes vêm do vault, e sem elas a lista ficaria pela metade.
                val (catalog, keys) =
                    coroutineScope {
                        val catalog = async { providers.catalog() }
                        val overview = async { vault.list() }
                        catalog.await() to overview.await()
                    }
                if (started == round) {
                    val before = mutableState.value.catalog
                    mutableState.update { it.copy(phase = ProvidersPhase.Ready) }
                    apply(before, catalog.copy(providers = catalog.providers + pageTools(keys.entries)))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: ProvidersSessionExpiredException) {
                if (started == round) expire()
            } catch (_: VaultSessionExpiredException) {
                if (started == round) expire()
            } catch (_: Exception) {
                // Uma falha na releitura por trás mantém o que já está na tela.
                if (started == round) {
                    mutableState.update { if (it.phase == ProvidersPhase.Ready) it else it.copy(phase = ProvidersPhase.Failed) }
                }
            }
            syncPolling()
            syncMachinesPolling()
        }

        /**
         * Só a seção dos computadores mostra a falha: um erro aqui não derruba a página, e uma falha na releitura por trás
         * mantém a lista que já está na tela.
         */
        private suspend fun loadMachines() {
            val started = ++machinesRound
            try {
                val list = machines.list()
                if (started == machinesRound) {
                    mutableState.update { it.copy(machines = MachinesState.Ready(list.machines, list.catalog), now = clock.now()) }
                    syncMachinesPolling()
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: MachinesSessionExpiredException) {
                if (started == machinesRound) expire()
            } catch (_: Exception) {
                if (started == machinesRound) {
                    mutableState.update { if (it.machines is MachinesState.Ready) it else it.copy(machines = MachinesState.Failed) }
                }
            }
        }

        private fun patch(
            id: String,
            change: (Provider) -> Provider,
        ) {
            val before = mutableState.value.catalog ?: return
            apply(before, before.copy(providers = before.providers.map { if (it.id == id) change(it) else it }))
        }

        /**
         * Troca o catálogo da tela, solta a linha da seção em que estava quando o serviço aceita a chave enviada e anuncia o que
         * mudou desde o anterior; uma chave resolvida muda também o padrão, o saldo e o que o chat oferece.
         */
        private fun apply(
            before: ProvidersCatalog?,
            next: ProvidersCatalog,
        ) {
            val news =
                if (before == null) {
                    emptyList()
                } else {
                    serviceNews(serviceList(before.providers, emptyList()), serviceList(next.providers, emptyList()))
                }
            mutableState.update {
                val sentProvider = it.sent?.let { id -> next.providers.firstOrNull { provider -> provider.id == id } }
                val accepted =
                    sentProvider != null && sentProvider.candidate == null && sentProvider.current?.status == VaultKeyStatus.Valid
                it.copy(
                    catalog = next,
                    sent = if (accepted) null else it.sent,
                    announcement = if (news.isEmpty()) it.announcement else news.joinToString(" "),
                )
            }
            if (news.isNotEmpty()) viewModelScope.launch { readAll() }
        }

        private fun syncPolling() {
            polling.sync(active = { visible && conferring() }) { load() }
        }

        /**
         * Os computadores se relêem a cada 30 s, ou a cada 10 s quando um modelo baixa ou um pedido espera o computador; só
         * com a página à vista e a sessão em pé. Cada leitura e cada pedido confere de novo qual dos dois ritmos vale.
         */
        private fun syncMachinesPolling() {
            val watching = { visible && mutableState.value.phase != ProvidersPhase.Expired }
            machinesPolling.sync(active = { watching() && !mutableState.value.computersBusy }) { loadMachines() }
            busyMachinesPolling.sync(active = { watching() && mutableState.value.computersBusy }) { loadMachines() }
        }

        private fun conferring(): Boolean {
            val current = mutableState.value
            return current.phase == ProvidersPhase.Ready && current.catalog?.ready == true && pendingCheck(current.providers)
        }
    }
