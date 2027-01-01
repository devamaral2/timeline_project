package app.braid.mobile.ui.project

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.externalrepositories.ExternalRepositoriesRepository
import app.braid.mobile.domain.machinefolders.MachineFoldersRepository
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.project.ProjectDetail
import app.braid.mobile.domain.project.ProjectItems
import app.braid.mobile.domain.project.ProjectNotFoundException
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import javax.inject.Inject

/** Quantas tarefas e quantos artefatos a tela abre mostrando, e quantos cada "Mostrar mais" acrescenta. */
const val PROJECT_LIST_SIZE = 10

/** O mesmo limite da API para a descrição. */
const val PROJECT_DESCRIPTION_MAX_LENGTH = 2000

const val PROJECT_REFRESH_FAILURE = "Não foi possível atualizar o projeto. Tente novamente."
const val PROJECT_SAVE_FAILURE = "Não foi possível salvar a descrição. Tente novamente."
const val PROJECT_APPEARANCE_SAVE_FAILURE = "Não foi possível salvar a aparência. Tente novamente."

enum class ProjectListName { Tasks, Artifacts }

/** Uma lista como a tela a mostra: as primeiras [limit] linhas do que foi lido. */
data class ProjectListView<T>(
    val rows: List<T>,
    val total: Int,
) {
    /** O "N" de "Mostrar mais N"; zero quando todas as linhas estão à vista. */
    val showMore: Int = (total - rows.size).coerceIn(0, PROJECT_LIST_SIZE)

    /** Passou de 10 linhas: há "Mostrar menos". */
    val expanded: Boolean = rows.size > PROJECT_LIST_SIZE
}

/** A descrição sendo escrita na própria tela. */
data class ProjectDescriptionEdit(
    val draft: String,
    val saving: Boolean = false,
    val error: String? = null,
)

/** O glifo e a cor predefinidos sendo escolhidos na própria tela (`null` volta ao automático). */
data class ProjectAppearanceEdit(
    val glyph: String?,
    val color: String?,
    val saving: Boolean = false,
    val error: String? = null,
)

sealed interface ProjectDetailUiState {
    data object Loading : ProjectDetailUiState

    /** O projeto não existe ou é de outro usuário. */
    data object Missing : ProjectDetailUiState

    /** A primeira leitura falhou; puxar para recarregar tenta de novo. */
    data class Failed(
        val refreshing: Boolean = false,
    ) : ProjectDetailUiState

    /** [now] é o instante da leitura: os "hoje, 09:00" saem dele. */
    data class Ready(
        val project: ProjectDetail,
        val now: Instant,
        val taskLimit: Int = PROJECT_LIST_SIZE,
        val artifactLimit: Int = PROJECT_LIST_SIZE,
        /** A lista que está crescendo; enquanto isso, nenhuma das duas pede mais. */
        val growing: ProjectListName? = null,
        val refreshing: Boolean = false,
        /** O aviso da última leitura que falhou, com o projeto mantido. */
        val notice: String? = null,
        /** Nula fora da edição da descrição. */
        val edit: ProjectDescriptionEdit? = null,
        /** Nula fora da edição de glifo e cor. */
        val appearanceEdit: ProjectAppearanceEdit? = null,
    ) : ProjectDetailUiState {
        val tasks: ProjectListView<TaskCard> = project.tasks.firstRows(taskLimit)
        val artifacts: ProjectListView<Artifact> = project.artifacts.firstRows(artifactLimit)
    }
}

private fun <T> ProjectItems<T>.firstRows(limit: Int) = ProjectListView(items.take(limit), total)

@HiltViewModel
class ProjectDetailViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val projects: ProjectRepository,
        repositories: ExternalRepositoriesRepository,
        folders: MachineFoldersRepository,
        machines: MachinesRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val projectId: String = checkNotNull(savedState["projectId"]) { "A rota do projeto leva o projectId." }
        private val mutableState = MutableStateFlow<ProjectDetailUiState>(ProjectDetailUiState.Loading)
        val state: StateFlow<ProjectDetailUiState> = mutableState.asStateFlow()

        /**
         * Uma ida à rede por vez: cada leitura pede os limites que valem quando ela começa, e uma resposta antiga não
         * desfaz a lista que cresceu nem o que acabou de ser gravado.
         */
        private val network = Mutex()
        private var resumedOnce = false

        /**
         * O código do projeto: o repositório, a chave do agente e a pasta. O que ele grava entra na tela sem fechar o que a pessoa
         * estiver editando em outra parte dela, e sem segurar o [network] enquanto o computador responde.
         */
        val code =
            ProjectCodeController(
                projectId = projectId,
                projects = projects,
                repositories = repositories,
                folders = folders,
                machines = machines,
                clock = clock,
                scope = viewModelScope,
                shown = { (mutableState.value as? ProjectDetailUiState.Ready)?.project?.info },
                onSaved = { info -> updateReady { it.copy(project = it.project.copy(info = info), now = clock.now()) } },
                onLinked = { computer ->
                    network.withLock {
                        updateReady {
                            val computers = it.project.computers.filter { known -> known.id != computer.id } + computer
                            it.copy(project = it.project.copy(computers = computers))
                        }
                    }
                },
            )

        init {
            // A chave do agente fala do repositório do projeto, venha ele de onde vier (a leitura, o puxar, a gravação).
            viewModelScope.launch {
                mutableState
                    .map { (it as? ProjectDetailUiState.Ready)?.project?.info?.repository }
                    .distinctUntilChanged()
                    .collect { code.repositoryChanged(it) }
            }
            viewModelScope.launch {
                network.withLock {
                    try {
                        mutableState.value = ProjectDetailUiState.Ready(read(PROJECT_LIST_SIZE, PROJECT_LIST_SIZE), clock.now())
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (missing: ProjectNotFoundException) {
                        mutableState.value = ProjectDetailUiState.Missing
                    } catch (failure: Exception) {
                        mutableState.value = ProjectDetailUiState.Failed()
                    }
                }
            }
        }

        /** A tela voltou à vista (de uma tarefa ou de um artefato da lista): relê, menos na primeira vez, que é a de abrir. */
        fun onResume() {
            if (resumedOnce && mutableState.value is ProjectDetailUiState.Ready) {
                viewModelScope.launch { reread() }
            }
            resumedOnce = true
        }

        /** O puxar para recarregar: vale com o projeto na tela e depois de a primeira leitura falhar. */
        fun pull() {
            when (val current = mutableState.value) {
                is ProjectDetailUiState.Ready -> {
                    if (current.refreshing) return
                    updateReady { it.copy(refreshing = true) }
                }
                is ProjectDetailUiState.Failed -> {
                    if (current.refreshing) return
                    mutableState.value = ProjectDetailUiState.Failed(refreshing = true)
                }
                else -> return
            }
            viewModelScope.launch {
                try {
                    reread()
                } finally {
                    mutableState.update {
                        when (it) {
                            is ProjectDetailUiState.Ready -> it.copy(refreshing = false)
                            is ProjectDetailUiState.Failed -> it.copy(refreshing = false)
                            else -> it
                        }
                    }
                }
            }
        }

        /** Relê com os limites da tela. O que sumiu vira "não encontrado"; outra falha mantém o que está e avisa. */
        private suspend fun reread() {
            network.withLock {
                val shown = mutableState.value as? ProjectDetailUiState.Ready
                try {
                    val project = read(shown?.taskLimit ?: PROJECT_LIST_SIZE, shown?.artifactLimit ?: PROJECT_LIST_SIZE)
                    mutableState.update {
                        if (it is ProjectDetailUiState.Ready) {
                            it.copy(project = project, now = clock.now(), notice = null)
                        } else {
                            ProjectDetailUiState.Ready(project, clock.now())
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: ProjectNotFoundException) {
                    mutableState.value = ProjectDetailUiState.Missing
                } catch (failure: Exception) {
                    updateReady { it.copy(notice = PROJECT_REFRESH_FAILURE) }
                }
            }
        }

        private suspend fun read(
            taskLimit: Int,
            artifactLimit: Int,
        ): ProjectDetail = projects.detail(projectId, taskLimit, artifactLimit)

        /** "Mostrar mais N": pede de novo com o limite da lista acrescido de 10. A falha mantém a lista e avisa. */
        fun showMore(list: ProjectListName) {
            val ready = mutableState.value as? ProjectDetailUiState.Ready ?: return
            if (ready.growing != null) return
            updateReady { it.copy(growing = list) }
            viewModelScope.launch {
                network.withLock {
                    val shown = mutableState.value as? ProjectDetailUiState.Ready ?: return@withLock
                    val taskLimit = shown.taskLimit + if (list == ProjectListName.Tasks) PROJECT_LIST_SIZE else 0
                    val artifactLimit = shown.artifactLimit + if (list == ProjectListName.Artifacts) PROJECT_LIST_SIZE else 0
                    try {
                        val project = read(taskLimit, artifactLimit)
                        updateReady {
                            it.copy(
                                project = project,
                                now = clock.now(),
                                taskLimit = taskLimit,
                                artifactLimit = artifactLimit,
                                growing = null,
                                notice = null,
                            )
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        updateReady { it.copy(growing = null, notice = PROJECT_REFRESH_FAILURE) }
                    }
                }
            }
        }

        /** "Mostrar menos": volta a 10 linhas, sem pedir nada. */
        fun showLess(list: ProjectListName) =
            updateReady {
                when {
                    it.growing != null -> it
                    list == ProjectListName.Tasks -> it.copy(taskLimit = PROJECT_LIST_SIZE)
                    else -> it.copy(artifactLimit = PROJECT_LIST_SIZE)
                }
            }

        fun startEdit() =
            updateReady {
                if (it.edit != null || it.appearanceEdit != null) {
                    it
                } else {
                    it.copy(edit = ProjectDescriptionEdit(it.project.info.description))
                }
            }

        fun changeDraft(text: String) =
            updateEdit {
                if (it.saving) it else it.copy(draft = capDescription(text))
            }

        fun cancelEdit() =
            updateReady {
                if (it.edit?.saving == true) it else it.copy(edit = null)
            }

        fun save() {
            val edit = (mutableState.value as? ProjectDetailUiState.Ready)?.edit ?: return
            if (edit.saving) return
            updateEdit { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                network.withLock {
                    try {
                        val info = projects.updateDescription(projectId, edit.draft)
                        updateReady { it.copy(project = it.project.copy(info = info), now = clock.now(), edit = null) }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        updateEdit { it.copy(saving = false, error = PROJECT_SAVE_FAILURE) }
                    }
                }
            }
        }

        fun startAppearanceEdit() =
            updateReady {
                if (it.appearanceEdit != null || it.edit != null) {
                    it
                } else {
                    val project = it.project.info.project
                    // O glifo automático abre como "Automático": só o escolhido volta para o servidor.
                    val glyph = project.glyph.takeIf { project.glyphChosen }
                    it.copy(appearanceEdit = ProjectAppearanceEdit(glyph = glyph, color = project.color))
                }
            }

        fun selectGlyph(glyph: String?) =
            updateAppearanceEdit {
                if (it.saving) it else it.copy(glyph = glyph)
            }

        fun selectColor(color: String?) =
            updateAppearanceEdit {
                if (it.saving) it else it.copy(color = color)
            }

        fun cancelAppearanceEdit() =
            updateReady {
                if (it.appearanceEdit?.saving == true) it else it.copy(appearanceEdit = null)
            }

        fun saveAppearance() {
            val appearance = (mutableState.value as? ProjectDetailUiState.Ready)?.appearanceEdit ?: return
            if (appearance.saving) return
            updateAppearanceEdit { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                network.withLock {
                    try {
                        val info = projects.updateAppearance(projectId, appearance.glyph, appearance.color)
                        updateReady { it.copy(project = it.project.copy(info = info), now = clock.now(), appearanceEdit = null) }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        updateAppearanceEdit { it.copy(saving = false, error = PROJECT_APPEARANCE_SAVE_FAILURE) }
                    }
                }
            }
        }

        private fun updateReady(transform: (ProjectDetailUiState.Ready) -> ProjectDetailUiState.Ready) =
            mutableState.update { (it as? ProjectDetailUiState.Ready)?.let(transform) ?: it }

        private fun updateEdit(transform: (ProjectDescriptionEdit) -> ProjectDescriptionEdit) =
            updateReady { ready -> ready.edit?.let { ready.copy(edit = transform(it)) } ?: ready }

        private fun updateAppearanceEdit(transform: (ProjectAppearanceEdit) -> ProjectAppearanceEdit) =
            updateReady { ready -> ready.appearanceEdit?.let { ready.copy(appearanceEdit = transform(it)) } ?: ready }
    }

/** Corta no limite como o `maxlength` do navegador, sem partir um par substituto (um emoji) ao meio. */
internal fun capDescription(text: String): String {
    if (text.length <= PROJECT_DESCRIPTION_MAX_LENGTH) return text
    val cut = text.take(PROJECT_DESCRIPTION_MAX_LENGTH)
    return if (cut.last().isHighSurrogate()) cut.dropLast(1) else cut
}
