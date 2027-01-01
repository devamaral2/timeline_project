package app.braid.mobile.ui.project

import androidx.compose.runtime.Immutable
import app.braid.mobile.domain.externalrepositories.ChosenRepository
import app.braid.mobile.domain.externalrepositories.ExternalRepositoriesRepository
import app.braid.mobile.domain.externalrepositories.RepositoryConfirmationException
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.externalrepositories.githubRepositoryFrom
import app.braid.mobile.domain.machinefolders.MachineFoldersRepository
import app.braid.mobile.domain.machinefolders.folderFailureText
import app.braid.mobile.domain.machinefolders.needsReplace
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.project.ProjectComputer
import app.braid.mobile.domain.project.ProjectInfo
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.ui.folders.ChosenFolder
import app.braid.mobile.ui.folders.FolderPickerController
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** A chave "O agente trabalha sozinho neste repositório": ainda lendo, sem poder conferir, ou ligada ([Ready] com o repositório) ou desligada (nulo). */
sealed interface AutonomyState {
    data object Loading : AutonomyState

    data object Unknown : AutonomyState

    data class Ready(
        val chosen: ChosenRepository?,
    ) : AutonomyState
}

/** O que a seção "Código" mostra além do que o projeto tem: a edição do repositório, a chave do agente e a ligação da pasta. */
@Immutable
data class ProjectCodeState(
    /** O campo do repositório, aberto com o que a pessoa escreve; nulo fora da edição. */
    val repositoryDraft: String? = null,
    val repositoryBusy: Boolean = false,
    /** Dentro da edição, é o do campo; fora dela, o da troca ou da retirada. */
    val repositoryProblem: String? = null,
    val autonomy: AutonomyState = AutonomyState.Loading,
    val autonomyBusy: Boolean = false,
    val autonomyProblem: Boolean = false,
    /** O aviso do repositório público (ou do que não deu para conferir), que a pessoa precisa confirmar. */
    val warning: RepositoryWarning? = null,
    /** A escolha da pasta está à vista. */
    val picking: Boolean = false,
    val folderBusy: Boolean = false,
    val folderProblem: String? = null,
    /** A pasta que a pessoa quer trocar pela que o projeto já tem nesse computador: espera o sim. */
    val replacing: ChosenFolder? = null,
    /** "A pasta foi ligada no computador." */
    val linked: String? = null,
)

/**
 * O código do projeto nos detalhes (ADR 0103), o `ProjectCodeSection.tsx` do web: o repositório do GitHub e os computadores em que o
 * projeto tem uma pasta. Ligar o repositório é só um dado; deixar o agente escrever nele sem perguntar é a chave ao lado (ADR 0095),
 * que nasce desligada e sempre passa pelo aviso do público.
 *
 * Tirar ou trocar o repositório antes revoga o que o agente podia fazer nele: se a leitura ou a revogação falhar, nada muda e a tela
 * diz a falha. A chave e a gravação do repositório andam uma por vez ([writes]), para a leitura da liberação nunca perder uma que
 * ainda está sendo dada.
 */
class ProjectCodeController(
    private val projectId: String,
    private val projects: ProjectRepository,
    private val repositories: ExternalRepositoriesRepository,
    private val folders: MachineFoldersRepository,
    machines: MachinesRepository,
    clock: AppClock,
    private val scope: CoroutineScope,
    /** O projeto como está na tela agora. */
    private val shown: () -> ProjectInfo?,
    /** O repositório foi gravado: a tela passa a mostrar o que a API devolveu. */
    private val onSaved: (ProjectInfo) -> Unit,
    /** A pasta foi ligada: o computador entra na lista do projeto. */
    private val onLinked: suspend (ProjectComputer) -> Unit,
) {
    private val mutableState = MutableStateFlow(ProjectCodeState())
    val state: StateFlow<ProjectCodeState> = mutableState.asStateFlow()

    /** A escolha da pasta, aberta só enquanto a pessoa a pede. */
    val picker = FolderPickerController(machines, folders, clock, scope) { expired() }

    private val writes = Mutex()

    /** O repositório de que a chave fala: troca quando o projeto muda de repositório, venha a mudança de onde vier. */
    private var autonomyFor: String? = null
    private var autonomyJob: Job? = null

    /** O repositório do projeto mudou (ou foi lido pela primeira vez): a chave passa a falar dele e o lê de novo. */
    fun repositoryChanged(repository: String?) {
        if (repository == autonomyFor) return
        autonomyFor = repository
        autonomyJob?.cancel()
        mutableState.update {
            it.copy(autonomy = AutonomyState.Loading, autonomyBusy = false, autonomyProblem = false, warning = null)
        }
        if (repository != null) autonomyJob = scope.launch { loadAutonomy(repository) }
    }

    /** "Tentar de novo" da chave que não deu para conferir. */
    fun retryAutonomy() {
        val repository = autonomyFor ?: return
        mutableState.update { it.copy(autonomy = AutonomyState.Loading) }
        autonomyJob?.cancel()
        autonomyJob = scope.launch { loadAutonomy(repository) }
    }

    private suspend fun loadAutonomy(repository: String) {
        try {
            val chosen = repositories.chosen().firstOrNull { it.repository == repository }
            if (repository == autonomyFor) mutableState.update { it.copy(autonomy = AutonomyState.Ready(chosen)) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (repository == autonomyFor) mutableState.update { it.copy(autonomy = AutonomyState.Unknown) }
        }
    }

    /** A chave: desligada liga (com o aviso, se for público ou não der para conferir), ligada desliga. */
    fun toggleAutonomy() {
        val ready = mutableState.value.autonomy as? AutonomyState.Ready ?: return
        turn(on = ready.chosen == null, confirmed = false)
    }

    /** "Deixar mesmo assim": a pessoa leu o aviso. */
    fun confirmWarning() {
        if (mutableState.value.warning != null) turn(on = true, confirmed = true)
    }

    fun cancelWarning() = mutableState.update { if (it.autonomyBusy) it else it.copy(warning = null, autonomyProblem = false) }

    private fun turn(
        on: Boolean,
        confirmed: Boolean,
    ) {
        val repository = autonomyFor ?: return
        val current = mutableState.value
        if (current.autonomyBusy || current.repositoryBusy) return
        mutableState.update { it.copy(autonomyBusy = true, autonomyProblem = false) }
        scope.launch {
            writes.withLock {
                try {
                    val chosen =
                        if (on) {
                            repositories.choose(repository, confirmed)
                        } else {
                            repositories.remove(repository)
                            null
                        }
                    if (repository == autonomyFor) {
                        mutableState.update {
                            it.copy(
                                autonomy = AutonomyState.Ready(chosen),
                                warning = if (confirmed) null else it.warning,
                            )
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (refusal: RepositoryConfirmationException) {
                    if (repository == autonomyFor) mutableState.update { it.copy(warning = refusal.warning) }
                } catch (_: Exception) {
                    if (repository == autonomyFor) mutableState.update { it.copy(autonomyProblem = true) }
                } finally {
                    if (repository == autonomyFor) mutableState.update { it.copy(autonomyBusy = false) }
                }
            }
        }
    }

    fun startRepositoryEdit() =
        mutableState.update {
            if (it.repositoryBusy) {
                it
            } else {
                it.copy(
                    repositoryDraft = shown()?.repository.orEmpty(),
                    repositoryProblem = null,
                )
            }
        }

    fun typeRepository(value: String) = mutableState.update { it.copy(repositoryDraft = value, repositoryProblem = null) }

    fun cancelRepositoryEdit() =
        mutableState.update {
            if (it.repositoryBusy) it else it.copy(repositoryDraft = null, repositoryProblem = null)
        }

    /** "Salvar" do campo: o endereço que a pessoa escreveu ou colou, ou o problema dele. */
    fun submitRepository() {
        val draft = mutableState.value.repositoryDraft ?: return
        val next = githubRepositoryFrom(draft)
        if (next != null) {
            saveRepository(next)
        } else {
            mutableState.update { it.copy(repositoryProblem = ProjectsTexts.REPOSITORY_INVALID) }
        }
    }

    /** "Tirar repositório". */
    fun removeRepository() = saveRepository(null)

    /**
     * Grava o repositório novo, ou nenhum. O agente deixa antes de trabalhar sozinho no que sai: se a revogação falhar, nada muda, e
     * a liberação nunca sobra num repositório que a pessoa acabou de tirar.
     */
    private fun saveRepository(next: String?) {
        val current = mutableState.value
        if (current.repositoryBusy || current.autonomyBusy) return
        mutableState.update { it.copy(repositoryBusy = true, repositoryProblem = null) }
        scope.launch {
            writes.withLock {
                try {
                    val repository = shown()?.repository
                    if (repository != null && repository != next) {
                        if (repositories.chosen().any { it.repository == repository }) {
                            repositories.remove(repository)
                            // A liberação já saiu: a chave mostra isso mesmo que a gravação abaixo falhe.
                            if (repository ==
                                autonomyFor
                            ) {
                                mutableState.update { it.copy(autonomy = AutonomyState.Ready(null), warning = null) }
                            }
                        }
                    }
                    onSaved(projects.updateRepository(projectId, next))
                    mutableState.update { it.copy(repositoryDraft = null) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    mutableState.update { it.copy(repositoryProblem = ProjectsTexts.REPOSITORY_FAILED) }
                } finally {
                    mutableState.update { it.copy(repositoryBusy = false) }
                }
            }
        }
    }

    /** "Escolher uma pasta" / "Trocar a pasta". */
    fun startPicking() {
        mutableState.update { it.copy(picking = true, linked = null, folderProblem = null) }
        picker.open()
    }

    /** "Cancelar" da escolha. */
    fun closePicking() {
        picker.close()
        mutableState.update { it.copy(picking = false, folderProblem = null) }
    }

    /** "Usar esta pasta". */
    fun useFolder(folder: ChosenFolder) = link(folder, replace = false)

    /** "Trocar a pasta" do aviso: o mesmo pedido, agora com o sim. */
    fun confirmReplace() {
        mutableState.value.replacing?.let { link(it, replace = true) }
    }

    fun cancelReplace() = mutableState.update { it.copy(replacing = null) }

    private fun expired() {
        closePicking()
        mutableState.update { it.copy(folderProblem = ProjectsTexts.SESSION_EXPIRED) }
    }

    private fun link(
        folder: ChosenFolder,
        replace: Boolean,
    ) {
        if (mutableState.value.folderBusy) return
        mutableState.update { it.copy(folderBusy = true, folderProblem = null) }
        scope.launch {
            try {
                // A ligação pode levar até 45 s: ela não segura nada além da própria tela.
                folders.open(folder.machineId, folder.path, projectId, replace)
                mutableState.update { it.copy(replacing = null, linked = ProjectsTexts.folderLinked(folder.machineName)) }
                onLinked(ProjectComputer(folder.machineId, folder.machineName))
                closePicking()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                mutableState.update {
                    if (!replace && needsReplace(failure)) {
                        it.copy(replacing = folder)
                    } else {
                        it.copy(replacing = null, folderProblem = folderFailureText(failure))
                    }
                }
            } finally {
                mutableState.update { it.copy(folderBusy = false) }
            }
        }
    }
}
