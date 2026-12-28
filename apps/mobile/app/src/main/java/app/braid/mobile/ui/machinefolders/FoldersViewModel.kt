package app.braid.mobile.ui.machinefolders

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.machinefolders.FolderCrumb
import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.machinefolders.FoldersSessionExpiredException
import app.braid.mobile.domain.machinefolders.MachineFolders
import app.braid.mobile.domain.machinefolders.MachineFoldersRepository
import app.braid.mobile.domain.machinefolders.firstOnline
import app.braid.mobile.domain.machinefolders.folderCrumbs
import app.braid.mobile.domain.machinefolders.folderFailureText
import app.braid.mobile.domain.machinefolders.folderInside
import app.braid.mobile.domain.machinefolders.folderParent
import app.braid.mobile.domain.machinefolders.needsReplace
import app.braid.mobile.domain.machinefolders.projectNameValid
import app.braid.mobile.domain.machinefolders.suggestedProjectName
import app.braid.mobile.domain.machinefolders.webTrim
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.machines.MachinesSessionExpiredException
import app.braid.mobile.domain.machines.seenText
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** O que a tela mostra no lugar de tudo: ainda lendo os computadores, ou sem poder seguir. [Ready] tem a lista e as pastas. */
enum class FoldersPhase { Loading, Failed, Expired, NoMachines, AllOffline, Ready }

/** Um computador da lista: [status] é "Ligado" ou "Desligado, visto há 2 h", fixado no instante da leitura. */
@Immutable
data class FolderMachine(
    val id: String,
    val name: String,
    val online: Boolean,
    val status: String,
)

/** A leitura das pastas da pasta em que se está. */
sealed interface FolderListing {
    data object Loading : FolderListing

    data class Failed(
        val message: String,
    ) : FolderListing

    data class Ready(
        val data: MachineFolders,
    ) : FolderListing
}

/** O formulário de abrir a pasta em que se está: o nome do projeto, a espera, o motivo da recusa e a troca de pasta a confirmar. */
@Immutable
data class OpenForm(
    val name: String = "",
    val busy: Boolean = false,
    val problem: String? = null,
    /** O projeto já tem outra pasta neste computador: a pessoa decide se troca. */
    val replacing: Boolean = false,
)

@Immutable
data class FoldersUiState(
    val phase: FoldersPhase = FoldersPhase.Loading,
    val machines: List<FolderMachine> = emptyList(),
    val machineId: String? = null,
    /** Relativo à pasta pessoal do computador escolhido; `""` é ela mesma. */
    val path: String = "",
    val listing: FolderListing = FolderListing.Loading,
    /** O projeto que a pessoa acabou de abrir nesta pasta: some ao sair dela. */
    val opened: Project? = null,
    val form: OpenForm = OpenForm(),
    val refreshing: Boolean = false,
) {
    val crumbs: List<FolderCrumb> get() = folderCrumbs(path)

    val machineName: String get() = machines.firstOrNull { it.id == machineId }?.name ?: "computador"

    /** O voltar do sistema sobe uma pasta enquanto a área das pastas está à vista e não é a pasta pessoal. */
    val canGoUp: Boolean get() = phase == FoldersPhase.Ready && path.isNotEmpty()
}

/**
 * A tela "Abrir pasta" (Configurações > Abrir pasta), como o `FoldersScreen.tsx` do web (ADR 0098): a pessoa escolhe um
 * computador ligado, navega pelas pastas da pasta pessoal dele e abre uma, que vira um projeto ligado a ela. Quem lê o disco é o
 * app do computador, e a API pode levar 15 s para responder: uma resposta atrasada nunca passa por cima da pasta atual.
 */
@HiltViewModel
class FoldersViewModel
    @Inject
    constructor(
        private val machinesRepository: MachinesRepository,
        private val folders: MachineFoldersRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(FoldersUiState())
        val state: StateFlow<FoldersUiState> = mutableState.asStateFlow()

        /** Sobe a cada leitura de pastas: só a última vale. */
        private var listRound = 0

        /** Sobe a cada mudança de pasta ou de computador: a resposta de um "Abrir" de outra pasta é descartada. */
        private var openRound = 0
        private var listJob: Job? = null

        /** A pessoa foi aos detalhes do projeto: ao voltar, a pasta é lida de novo (o projeto pode ter mudado de nome). */
        private var viewedProject = false

        init {
            viewModelScope.launch { start() }
        }

        /** "Tentar de novo" e "Entrar de novo": lê os computadores outra vez. Se a sessão acabou mesmo, a navegação leva ao login. */
        fun retry() {
            mutableState.update { it.copy(phase = FoldersPhase.Loading) }
            viewModelScope.launch { start() }
        }

        /** Puxar a tela: os computadores e a pasta em que se está. Sem computador escolhido, recomeça. */
        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            viewModelScope.launch {
                val current = mutableState.value
                val id = current.machineId
                if (id == null) {
                    start()
                } else {
                    coroutineScope {
                        launch { loadMachines() }
                        launch { read(id, current.path, loading = true).join() }
                    }
                }
                mutableState.update { it.copy(refreshing = false) }
            }
        }

        /** O computador desligado não se escolhe. */
        fun selectMachine(id: String) {
            if (mutableState.value.machines.none { it.id == id && it.online }) return
            go(id, "")
        }

        fun enter(name: String) {
            val current = mutableState.value
            val id = current.machineId ?: return
            go(id, folderInside(current.path, name))
        }

        /** Um toque na trilha: volta a essa pasta. */
        fun goTo(path: String) {
            val id = mutableState.value.machineId ?: return
            go(id, path)
        }

        /** O voltar do sistema numa subpasta: sobe um nível. */
        fun up() {
            val current = mutableState.value
            if (current.canGoUp) goTo(folderParent(current.path))
        }

        fun retryListing() {
            val current = mutableState.value
            current.machineId?.let { read(it, current.path, loading = true) }
        }

        /** "Ver o projeto": ao voltar a esta tela a pasta é relida. */
        fun projectViewed() {
            viewedProject = true
        }

        /** A tela voltou à vista: relê só depois de "Ver o projeto", nunca a cada vez que o app volta ao primeiro plano. */
        fun resumed() {
            if (!viewedProject) return
            viewedProject = false
            val current = mutableState.value
            val id = current.machineId ?: return
            if (current.listing is FolderListing.Ready) read(id, current.path, loading = false)
        }

        fun typeName(value: String) {
            mutableState.update { it.copy(form = it.form.copy(name = value, problem = null)) }
        }

        fun submit() {
            val form = mutableState.value.form
            if (form.busy) return
            if (!projectNameValid(form.name)) {
                mutableState.update { it.copy(form = it.form.copy(problem = FolderTexts.NAME_INVALID)) }
                return
            }
            open(replace = false)
        }

        fun confirmReplace() {
            if (!mutableState.value.form.busy) open(replace = true)
        }

        fun cancelReplace() {
            mutableState.update { it.copy(form = it.form.copy(replacing = false)) }
        }

        private fun open(replace: Boolean) {
            val current = mutableState.value
            val id = current.machineId ?: return
            val path = current.path
            val name = current.form.name.webTrim()
            val round = openRound
            mutableState.update { it.copy(form = it.form.copy(busy = true, problem = null)) }
            viewModelScope.launch {
                try {
                    val opened = folders.open(id, path, name, replace).project
                    if (round == openRound) mutableState.update { it.copy(opened = opened, form = it.form.copy(replacing = false)) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: FoldersSessionExpiredException) {
                    if (round == openRound) expire()
                } catch (failure: Exception) {
                    if (round == openRound) {
                        mutableState.update {
                            if (!replace && needsReplace(failure)) {
                                it.copy(form = it.form.copy(replacing = true))
                            } else {
                                it.copy(form = it.form.copy(replacing = false, problem = folderFailureText(failure)))
                            }
                        }
                    }
                } finally {
                    if (round == openRound) mutableState.update { it.copy(form = it.form.copy(busy = false)) }
                }
            }
        }

        private fun go(
            machineId: String,
            path: String,
        ) {
            openRound++
            mutableState.update { it.copy(machineId = machineId, path = path, opened = null) }
            read(machineId, path, loading = true)
        }

        /**
         * Lê as pastas de [path]. Com [loading] a lista some e o formulário renasce com o nome sugerido, como no web; sem ele (a
         * releitura de depois dos detalhes do projeto) o que se vê fica até a resposta, e uma falha não o troca.
         */
        private fun read(
            machineId: String,
            path: String,
            loading: Boolean,
        ): Job {
            val round = ++listRound
            listJob?.cancel()
            if (loading) {
                mutableState.update { it.copy(listing = FolderListing.Loading, form = OpenForm(name = suggestedProjectName(path))) }
            }
            val job =
                viewModelScope.launch {
                    try {
                        val data = folders.folders(machineId, path)
                        if (round == listRound) mutableState.update { it.copy(listing = FolderListing.Ready(data)) }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: FoldersSessionExpiredException) {
                        if (round == listRound) expire()
                    } catch (failure: Exception) {
                        if (round == listRound && loading) {
                            mutableState.update { it.copy(listing = FolderListing.Failed(folderFailureText(failure))) }
                        }
                    }
                }
            listJob = job
            return job
        }

        private fun expire() {
            mutableState.update { it.copy(phase = FoldersPhase.Expired) }
        }

        /** Lê os computadores e, sem nenhum escolhido, abre o primeiro ligado na pasta pessoal dele. */
        private suspend fun start() {
            val list = loadMachines() ?: return
            if (mutableState.value.machineId == null) firstOnline(list)?.let { go(it.id, "") }
        }

        /** A lista dos computadores, ou nulo se não deu. Falhar com a lista à vista a mantém. */
        private suspend fun loadMachines(): List<Machine>? =
            try {
                val list = machinesRepository.list().machines
                val now = clock.now()
                val rows =
                    list.map {
                        FolderMachine(
                            id = it.id,
                            name = it.name,
                            online = it.online,
                            status = if (it.online) FolderTexts.ONLINE else FolderTexts.offline(seenText(it.lastSeenAt, now)),
                        )
                    }
                mutableState.update {
                    val phase =
                        when {
                            list.isEmpty() -> FoldersPhase.NoMachines
                            it.machineId == null && firstOnline(list) == null -> FoldersPhase.AllOffline
                            else -> FoldersPhase.Ready
                        }
                    it.copy(phase = phase, machines = rows)
                }
                list
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: MachinesSessionExpiredException) {
                expire()
                null
            } catch (_: Exception) {
                mutableState.update { if (it.phase == FoldersPhase.Loading) it.copy(phase = FoldersPhase.Failed) else it }
                null
            }
    }
