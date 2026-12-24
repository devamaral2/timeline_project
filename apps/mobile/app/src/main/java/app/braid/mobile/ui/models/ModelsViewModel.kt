package app.braid.mobile.ui.models

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agents.PersonAgentsStore
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.machines.ComputerModel
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.MACHINES_BUSY_POLL_MS
import app.braid.mobile.domain.machines.MACHINES_POLL_MS
import app.braid.mobile.domain.machines.MachineNotFoundException
import app.braid.mobile.domain.machines.MachineTexts
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.machines.MachinesSessionExpiredException
import app.braid.mobile.domain.machines.ModelDoesNotFitException
import app.braid.mobile.domain.machines.ModelNotOnMachineException
import app.braid.mobile.domain.machines.ModelRequestAction
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.ModelsTexts
import app.braid.mobile.domain.providers.PROVIDERS_POLL_MS
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.providers.modelName
import app.braid.mobile.domain.providers.pendingCheck
import app.braid.mobile.domain.providers.serviceList
import app.braid.mobile.domain.providers.serviceNews
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VaultInvalidKeyException
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultNotReadyException
import app.braid.mobile.domain.vault.VaultRateLimitException
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.domain.vault.VaultSessionExpiredException
import app.braid.mobile.domain.vault.vaultWaitLabel
import app.braid.mobile.ui.picker.embeddedPick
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

/**
 * A página "Modelos e agentes" (spec #509), como o `models-screen.tsx` do web: o modelo em uso, o saldo grátis, a entrada dos
 * agentes, os serviços ligados, os que dá para ligar e a busca. Enquanto há chave conferindo e a página está à vista, a lista
 * é relida a cada segundo; uma leitura começada antes de uma gravação nunca desfaz na tela o que acabou de ser salvo.
 */
@HiltViewModel
class ModelsViewModel
    @Inject
    constructor(
        private val providers: ProvidersRepository,
        private val vault: VaultRepository,
        private val selector: ModelSelector,
        private val agents: PersonAgentsStore,
        private val machines: MachinesRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ModelsUiState(selector = selector.state.value, agents = agents.state.value))
        val state: StateFlow<ModelsUiState> = mutableState.asStateFlow()

        private val polling = PollingLoop(viewModelScope, PROVIDERS_POLL_MS)
        private val machinesPolling = PollingLoop(viewModelScope, MACHINES_POLL_MS)

        /** Com um modelo baixando ou um pedido esperando o computador, os computadores se relêem mais depressa. */
        private val busyMachinesPolling = PollingLoop(viewModelScope, MACHINES_BUSY_POLL_MS)
        private var visible = false
        private var left = false

        /** Sobe a cada leitura e a cada gravação que deu certo: uma leitura mais velha que isso é descartada. */
        private var round = 0

        /** Sobe a cada leitura dos computadores e a cada remoção: uma leitura começada antes de uma remoção não a desfaz. */
        private var machinesRound = 0

        /** O que se pediu no seletor de "Trocar" além do que vai no pedido; volta na próxima abertura. */
        private var pickMemory = PickerMemory()

        init {
            viewModelScope.launch { selector.state.collect { read -> mutableState.update { it.copy(selector = read) } } }
            viewModelScope.launch { agents.state.collect { read -> mutableState.update { it.copy(agents = read) } } }
            viewModelScope.launch { load() }
            viewModelScope.launch { loadMachines() }
            viewModelScope.launch {
                selector.reload()
                mutableState.update { it.copy(optionsRead = true) }
            }
            agents.load()
        }

        /** A página está à vista ou não: a conferência só anda com ela à vista, e voltar a ela relê o que pode ter mudado. */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) {
                left = true
            } else if (left && mutableState.value.loaded) {
                left = false
                agents.load()
                viewModelScope.launch { readAll() }
                viewModelScope.launch { loadMachines() }
            }
            syncPolling()
            syncMachinesPolling()
        }

        /** O puxar para atualizar. */
        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            agents.load()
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
                                    MachinesState.Ready(current.machines.filter { entry -> entry.id != machine.id })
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
            val action = model.action?.kind ?: return
            val key = model.key
            if (key in mutableState.value.sending) return
            mutableState.update {
                it.copy(sending = it.sending + key, modelErrors = it.modelErrors - key, announcement = "")
            }
            viewModelScope.launch {
                try {
                    val machine = machines.requestModel(model.machineId, model.id, action)
                    machinesRound++
                    mutableState.update {
                        val current = it.machines
                        it.copy(
                            machines =
                                if (current is MachinesState.Ready) {
                                    MachinesState.Ready(current.machines.map { entry -> if (entry.id == machine.id) machine else entry })
                                } else {
                                    current
                                },
                            now = clock.now(),
                            announcement =
                                if (action == ModelRequestAction.Download) {
                                    ComputerModelTexts.requested(model.name)
                                } else {
                                    ComputerModelTexts.stopRequested(model.name)
                                },
                            // O botão que pediu foi trocado (ou saiu): o foco fica no que o substituiu, ou na linha do modelo.
                            modelFocus = key,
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
                } catch (_: Exception) {
                    failRequest(key, ComputerModelTexts.REQUEST_FAILED)
                } finally {
                    mutableState.update { it.copy(sending = it.sending - key) }
                }
                syncMachinesPolling()
            }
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
            mutableState.update { it.copy(phase = ModelsPhase.Loading) }
            agents.load()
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

        fun showAll() {
            mutableState.update { it.copy(showAll = true, focusRow = it.nextHidden?.id) }
        }

        fun focused() {
            mutableState.update { it.copy(focusRow = null) }
        }

        /** Sair da página apaga o que foi digitado sem enviar e fecha o que estava por cima. */
        fun leave() {
            mutableState.update { it.copy(form = null, removal = null, picking = null, machineRemoval = null) }
        }

        fun openForm(provider: String) {
            mutableState.update { it.copy(form = KeyForm(provider)) }
        }

        fun type(value: String) {
            mutableState.update {
                it.copy(form = it.form?.copy(draft = SecretDraft(value.take(VAULT_KEY_MAX_LENGTH)), problem = null))
            }
        }

        /** "Cancelar", o voltar e a saída da página: o que foi digitado é esquecido. */
        fun closeForm() {
            mutableState.update { it.copy(form = null) }
        }

        fun save() {
            val current = mutableState.value
            val form = current.form ?: return
            val value = form.draft.value.trim()
            if (form.saving || value.length < VAULT_KEY_MIN_LENGTH || current.catalog?.ready != true) return
            val id = form.provider
            mutableState.update { it.copy(form = form.copy(saving = true, problem = null), announcement = "") }
            viewModelScope.launch {
                try {
                    val saved = vault.save(id, value)
                    round++
                    mutableState.update {
                        // Fechado no meio do envio, o formulário não volta.
                        if (it.form.isSaving(id)) it.copy(form = KeyForm(id, sent = true)) else it
                    }
                    patch(id) {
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
                } catch (limit: VaultRateLimitException) {
                    fail(id, ModelsTexts.rateLimited(vaultWaitLabel(limit.retryAfterSeconds)))
                } catch (_: VaultNotReadyException) {
                    mutableState.update { it.copy(catalog = it.catalog?.copy(ready = false)) }
                    fail(id, ModelsTexts.NOT_READY_SAVE)
                } catch (_: VaultInvalidKeyException) {
                    fail(id, ModelsTexts.INVALID_KEY)
                } catch (_: Exception) {
                    fail(id, ModelsTexts.SAVE_FAILED)
                }
                syncPolling()
            }
        }

        fun askRemove(
            provider: String,
            way: KeyWay,
        ) {
            val service = mutableState.value.services.firstOrNull { row -> row.providers.any { it.id == provider } } ?: return
            val of = if (way == KeyWay.Plan) ModelsTexts.PLAN_ACTION_OF else service.of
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
                        it.copy(removal = null, form = null, announcement = ModelsTexts.removed(removal.of), focusRow = row?.id)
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

        /** "Trocar": o seletor abre sobre o modelo padrão. */
        fun openPicker() {
            val current = mutableState.value
            if (!current.pickable || current.savingModel) return
            val choice = current.chosen?.choice
            val value =
                choice?.let { ModelSelection(ModelProvider(it.provider), it.model, it.effort) }
            val companies =
                current.selector.options
                    ?.companies
                    .orEmpty()
            mutableState.update { it.copy(picking = embeddedPick(value, companies, pickMemory)) }
        }

        fun pick(
            asked: ModelSelection?,
            memory: PickerMemory,
        ) {
            mutableState.update { it.copy(picking = it.picking?.choose(asked, memory)) }
        }

        /** Fechar sem escolher não muda nada. */
        fun closePicker() {
            val picking = mutableState.value.picking ?: return
            mutableState.update { it.copy(picking = null) }
            if (!picking.changed) return
            val companies =
                mutableState.value.selector.options
                    ?.companies
                    .orEmpty()
            val model = picking.model(companies) ?: return
            pickMemory = picking.kept()
            changeModel(model)
        }

        fun toggleFavorite(modelId: String) {
            viewModelScope.launch { selector.toggleFavorite(modelId) }
        }

        private fun changeModel(model: ModelSelection) {
            mutableState.update { it.copy(savingModel = true, modelFailed = false, announcement = "") }
            viewModelScope.launch {
                try {
                    val saved = providers.setDefaultModel(DefaultChoice(model.provider.code, model.model, model.effort))
                    round++
                    mutableState.update {
                        val companies =
                            it.selector.options
                                ?.companies
                                .orEmpty()
                        val name = modelName(model.provider.code, model.model, it.providers, companies)
                        val service = it.providers.firstOrNull { entry -> entry.id == model.provider.code }?.name
                        it.copy(chosen = saved, announcement = ModelsTexts.modelSaved(name, service ?: model.provider.code))
                    }
                    // Sem esperar a releitura: "Trocar" volta assim que o padrão foi gravado.
                    viewModelScope.launch { readAll() }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ProvidersSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(modelFailed = true) }
                } finally {
                    mutableState.update { it.copy(savingModel = false) }
                }
            }
        }

        /** Abrir ou fechar uma linha descarta o formulário e a confirmação. */
        private fun show(row: OpenRow?) {
            mutableState.update { it.copy(open = row, form = null, removal = null) }
        }

        private fun fail(
            id: String,
            message: String,
        ) {
            mutableState.update {
                val form = it.form
                if (form != null && form.isSaving(id)) it.copy(form = form.copy(saving = false, problem = message)) else it
            }
        }

        private fun expire() {
            mutableState.update {
                it.copy(phase = ModelsPhase.Expired, form = null, removal = null, picking = null, machineRemoval = null)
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
                val (catalog, chosen, free) =
                    coroutineScope {
                        val catalog = async { providers.catalog() }
                        val chosen = async { providers.defaultModel() }
                        // Ler o uso grátis é um extra: se falhar, a página segue sem o saldo.
                        val free = async { providers.freeUsage() }
                        Triple(catalog.await(), chosen.await(), free.await())
                    }
                if (started == round) {
                    val before = mutableState.value.catalog
                    mutableState.update { it.copy(phase = ModelsPhase.Ready, chosen = chosen, free = free) }
                    apply(before, catalog)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: ProvidersSessionExpiredException) {
                if (started == round) expire()
            } catch (_: Exception) {
                // Uma falha na releitura por trás mantém o que já está na tela.
                if (started == round) {
                    mutableState.update { if (it.phase == ModelsPhase.Ready) it else it.copy(phase = ModelsPhase.Failed) }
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
                    mutableState.update { it.copy(machines = MachinesState.Ready(list), now = clock.now()) }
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
         * Troca o catálogo da tela, fecha o formulário da chave que o serviço aceitou e anuncia o que mudou desde o anterior;
         * uma chave resolvida muda também o padrão, o saldo e o que o chat oferece.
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
                val form = it.form
                val sent = form?.takeIf { open -> open.sent }?.let { open -> next.providers.firstOrNull { it.id == open.provider } }
                val accepted = sent != null && sent.candidate == null && sent.current?.status == VaultKeyStatus.Valid
                it.copy(
                    catalog = next,
                    form = if (accepted) null else form,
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
            val watching = { visible && mutableState.value.phase != ModelsPhase.Expired }
            machinesPolling.sync(active = { watching() && !mutableState.value.computersBusy }) { loadMachines() }
            busyMachinesPolling.sync(active = { watching() && mutableState.value.computersBusy }) { loadMachines() }
        }

        private fun conferring(): Boolean {
            val current = mutableState.value
            return current.phase == ModelsPhase.Ready && current.catalog?.ready == true && pendingCheck(current.providers)
        }
    }

private fun KeyForm?.isSaving(provider: String): Boolean = this != null && this.provider == provider && saving
