package app.braid.mobile.ui.folders

import androidx.compose.runtime.Immutable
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
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.machines.MachinesSessionExpiredException
import app.braid.mobile.domain.machines.seenText
import app.braid.mobile.domain.time.AppClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Uma pasta de um computador, escolhida para ser a de um projeto: o caminho é relativo à pasta pessoal dele. */
@Immutable
data class ChosenFolder(
    val machineId: String,
    val machineName: String,
    val path: String,
) {
    val text: String get() = FolderTexts.chosen(path, machineName)
}

/** O que a escolha mostra no lugar de tudo: ainda lendo os computadores, ou sem poder seguir. [Ready] tem a lista e as pastas. */
enum class PickerPhase { Closed, Loading, Failed, NoMachines, AllOffline, Ready }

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

@Immutable
data class FolderPickerState(
    val phase: PickerPhase = PickerPhase.Closed,
    val machines: List<FolderMachine> = emptyList(),
    val machineId: String? = null,
    /** Relativo à pasta pessoal do computador escolhido; `""` é ela mesma. */
    val path: String = "",
    val listing: FolderListing = FolderListing.Loading,
) {
    val crumbs: List<FolderCrumb> get() = folderCrumbs(path)

    val machineName: String get() = machines.firstOrNull { it.id == machineId }?.name ?: "computador"

    /** O voltar do sistema sobe uma pasta enquanto a área das pastas está à vista e não é a pasta pessoal. */
    val canGoUp: Boolean get() = phase == PickerPhase.Ready && path.isNotEmpty()

    /** A pasta em que se está, pronta para ser usada: nada de pasta pessoal, nem pasta que já é de um projeto. */
    fun usable(): ChosenFolder? {
        val id = machineId ?: return null
        val ready = listing as? FolderListing.Ready ?: return null
        return ChosenFolder(id, machineName, path).takeIf { phase == PickerPhase.Ready && path.isNotEmpty() && ready.data.project == null }
    }
}

/**
 * A escolha de uma pasta do computador (o `FolderPicker.tsx` do web, ADR 0102), no projeto novo e nos detalhes do projeto: a
 * pessoa escolhe um computador ligado, navega pelas pastas da pasta pessoal dele e usa uma. Quem lê o disco é o app do computador,
 * e a API pode levar 15 s para responder: uma resposta atrasada nunca passa por cima da pasta atual. Só lê quando é aberta
 * ([open]) e para tudo quando é fechada ([close]). [onExpired] é dito quando a sessão acaba no meio da leitura.
 */
class FolderPickerController(
    private val machinesRepository: MachinesRepository,
    private val folders: MachineFoldersRepository,
    private val clock: AppClock,
    private val scope: CoroutineScope,
    private val onExpired: () -> Unit,
) {
    private val mutableState = MutableStateFlow(FolderPickerState())
    val state: StateFlow<FolderPickerState> = mutableState.asStateFlow()

    /** Sobe a cada leitura dos computadores e a cada fechada: só a última vale. */
    private var startRound = 0

    /** Sobe a cada leitura de pastas e a cada fechada: só a última vale. */
    private var listRound = 0
    private var startJob: Job? = null
    private var listJob: Job? = null

    /** Abre a escolha do começo: lê os computadores e entra na pasta pessoal do primeiro ligado. Também é o "Tentar de novo". */
    fun open() {
        listRound++
        listJob?.cancel()
        mutableState.value = FolderPickerState(phase = PickerPhase.Loading)
        val mine = ++startRound
        startJob?.cancel()
        startJob = scope.launch { start(mine) }
    }

    /** Fecha a escolha: nada mais é lido, e uma resposta que ainda chega não volta à tela. */
    fun close() {
        startRound++
        listRound++
        startJob?.cancel()
        listJob?.cancel()
        mutableState.value = FolderPickerState()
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
        current.machineId?.let { read(it, current.path) }
    }

    private fun go(
        machineId: String,
        path: String,
    ) {
        mutableState.update { it.copy(machineId = machineId, path = path) }
        read(machineId, path)
    }

    private fun read(
        machineId: String,
        path: String,
    ) {
        val mine = ++listRound
        listJob?.cancel()
        mutableState.update { it.copy(listing = FolderListing.Loading) }
        listJob =
            scope.launch {
                try {
                    val data = folders.folders(machineId, path)
                    if (mine == listRound) mutableState.update { it.copy(listing = FolderListing.Ready(data)) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: FoldersSessionExpiredException) {
                    if (mine == listRound) expire()
                } catch (failure: Exception) {
                    if (mine == listRound) mutableState.update { it.copy(listing = FolderListing.Failed(folderFailureText(failure))) }
                }
            }
    }

    private fun expire() {
        close()
        onExpired()
    }

    private suspend fun start(mine: Int) {
        try {
            val list = machinesRepository.list().machines
            if (mine != startRound) return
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
            val first = firstOnline(list)
            val phase =
                when {
                    list.isEmpty() -> PickerPhase.NoMachines
                    first == null -> PickerPhase.AllOffline
                    else -> PickerPhase.Ready
                }
            mutableState.update { it.copy(phase = phase, machines = rows) }
            if (first != null) go(first.id, "")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: MachinesSessionExpiredException) {
            if (mine == startRound) expire()
        } catch (_: Exception) {
            if (mine == startRound) mutableState.update { it.copy(phase = PickerPhase.Failed) }
        }
    }
}
