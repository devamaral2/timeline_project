package app.braid.mobile.ui.projects

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.externalrepositories.githubRepositoryFrom
import app.braid.mobile.domain.machinefolders.FoldersSessionExpiredException
import app.braid.mobile.domain.machinefolders.MachineFoldersRepository
import app.braid.mobile.domain.machinefolders.folderFailureText
import app.braid.mobile.domain.machinefolders.projectNameValid
import app.braid.mobile.domain.machinefolders.suggestedProjectName
import app.braid.mobile.domain.machinefolders.webTrim
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.project.CodePlace
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectNameTakenException
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.project.ProjectsSessionExpiredException
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.ui.folders.ChosenFolder
import app.braid.mobile.ui.folders.FolderPickerController
import app.braid.mobile.ui.project.capDescription
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** O campo a que um problema do formulário pertence. */
enum class NewProjectField { Name, Repository, Folder, Form }

@Immutable
data class NewProjectProblem(
    val field: NewProjectField,
    val text: String,
)

/** O projeto que já nasceu e ficou sem a pasta: dali em diante só se liga a pasta, sem criar outro. */
@Immutable
data class UnlinkedProject(
    val project: Project,
    val reason: String,
)

@Immutable
data class NewProjectUiState(
    val name: String = "",
    val description: String = "",
    val place: CodePlace = CodePlace.Github,
    val repository: String = "",
    val folder: ChosenFolder? = null,
    val problem: NewProjectProblem? = null,
    val busy: Boolean = false,
    val unlinked: UnlinkedProject? = null,
    /** A sessão acabou no meio: a tela diz isso no lugar de tudo até a pessoa seguir. */
    val expired: Boolean = false,
    /** O id do projeto criado (e, com pasta, ligado): a tela abre os detalhes dele. */
    val finished: String? = null,
)

/**
 * "Novo projeto" (ADR 0103), como o `NewProjectScreen.tsx` do web: o nome, a descrição e onde está o código, que é um repositório do
 * GitHub, uma pasta do computador ou nada. Ligar o repositório é só um dado: não libera nada ao agente. Com pasta, o projeto nasce
 * primeiro e a pasta é ligada depois; se a ligação falhar, o projeto fica e a tela só repete a ligação, nunca cria outro.
 */
@HiltViewModel
class NewProjectViewModel
    @Inject
    constructor(
        private val projects: ProjectRepository,
        private val folders: MachineFoldersRepository,
        machines: MachinesRepository,
        clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(NewProjectUiState())
        val state: StateFlow<NewProjectUiState> = mutableState.asStateFlow()

        /** A escolha da pasta, aberta só enquanto a tela precisa dela. */
        val picker = FolderPickerController(machines, folders, clock, viewModelScope) { mutableState.update { it.copy(expired = true) } }

        fun typeName(value: String) = mutableState.update { it.copy(name = value, problem = null) }

        fun typeDescription(value: String) = mutableState.update { it.copy(description = capDescription(value)) }

        fun typeRepository(value: String) = mutableState.update { it.copy(repository = value, problem = null) }

        fun choosePlace(place: CodePlace) {
            if (mutableState.value.busy) return
            mutableState.update { it.copy(place = place, problem = null) }
            if (place == CodePlace.Folder && mutableState.value.folder == null) picker.open() else picker.close()
        }

        /** "Escolher outra pasta". */
        fun chooseAnotherFolder() {
            if (mutableState.value.busy) return
            mutableState.update { it.copy(folder = null) }
            picker.open()
        }

        /** "Usar esta pasta": o nome do projeto, se ainda não há, é o da pasta. */
        fun useFolder(folder: ChosenFolder) {
            mutableState.update {
                it.copy(
                    folder = folder,
                    problem = null,
                    name = if (it.name.webTrim().isEmpty()) suggestedProjectName(folder.path) else it.name,
                )
            }
            picker.close()
        }

        /** "Entrar de novo": a tela volta ao que estava; se a sessão acabou mesmo, a navegação leva ao login. */
        fun dismissExpired() = mutableState.update { it.copy(expired = false) }

        fun submit() {
            val current = mutableState.value
            if (current.busy) return
            if (!projectNameValid(current.name)) return fail(NewProjectField.Name, ProjectsTexts.NAME_INVALID)
            val repository = if (current.place == CodePlace.Github) githubRepositoryFrom(current.repository) else null
            if (current.place == CodePlace.Github &&
                repository == null
            ) {
                return fail(NewProjectField.Repository, ProjectsTexts.REPOSITORY_INVALID)
            }
            // "Criar projeto" usa a pasta aberta na escolha mesmo sem o "Usar esta pasta".
            val folder = if (current.place == CodePlace.Folder) current.folder ?: picker.state.value.here() else null
            if (current.place == CodePlace.Folder && folder == null) return fail(NewProjectField.Folder, ProjectsTexts.FOLDER_MISSING)
            mutableState.update { it.copy(problem = null, busy = true, folder = folder ?: it.folder) }
            if (folder != null) picker.close()
            viewModelScope.launch {
                try {
                    val project = projects.create(current.name.webTrim(), current.description.webTrim(), repository)
                    // O projeto já existe: daqui em diante só a ligação da pasta se repete.
                    if (folder != null) link(project, folder) else finish(project)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ProjectsSessionExpiredException) {
                    mutableState.update { it.copy(busy = false, expired = true) }
                } catch (_: ProjectNameTakenException) {
                    mutableState.update {
                        it.copy(
                            busy = false,
                            problem = NewProjectProblem(NewProjectField.Name, ProjectsTexts.NAME_TAKEN),
                        )
                    }
                } catch (_: Exception) {
                    mutableState.update {
                        it.copy(
                            busy = false,
                            problem = NewProjectProblem(NewProjectField.Form, ProjectsTexts.CREATE_FAILED),
                        )
                    }
                }
            }
        }

        /** "Tentar ligar de novo": liga a pasta ao projeto que já nasceu, sem criar outro. */
        fun linkAgain() {
            val current = mutableState.value
            val unlinked = current.unlinked ?: return
            val folder = current.folder ?: return
            if (current.busy) return
            mutableState.update { it.copy(busy = true) }
            viewModelScope.launch { link(unlinked.project, folder) }
        }

        private fun fail(
            field: NewProjectField,
            text: String,
        ) = mutableState.update { it.copy(problem = NewProjectProblem(field, text)) }

        private fun finish(project: Project) = mutableState.update { it.copy(busy = false, unlinked = null, finished = project.id) }

        /** Liga a pasta ao projeto que acabou de nascer. A falha não desfaz o projeto: a tela passa a dizer isso. */
        private suspend fun link(
            project: Project,
            folder: ChosenFolder,
        ) {
            try {
                folders.open(folder.machineId, folder.path, project.id, replace = false)
                finish(project)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: FoldersSessionExpiredException) {
                mutableState.update { it.copy(busy = false, unlinked = UnlinkedProject(project, ""), expired = true) }
            } catch (failure: Exception) {
                mutableState.update { it.copy(busy = false, unlinked = UnlinkedProject(project, folderFailureText(failure))) }
            }
        }
    }
