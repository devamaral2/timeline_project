package app.braid.mobile.ui.projects

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.externalrepositories.ChosenRepository
import app.braid.mobile.domain.externalrepositories.ExternalRepositoriesRepository
import app.braid.mobile.domain.externalrepositories.GrantRow
import app.braid.mobile.domain.externalrepositories.RepositoriesSessionExpiredException
import app.braid.mobile.domain.externalrepositories.RepositoryTexts
import app.braid.mobile.domain.externalrepositories.WritePermission
import app.braid.mobile.domain.externalrepositories.grantRows
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.project.ProjectSummary
import app.braid.mobile.domain.project.ProjectsSessionExpiredException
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

enum class ProjectsPhase { Loading, Ready, Failed, Expired }

/** O que o agente faz no GitHub sem perguntar, lido junto. */
@Immutable
data class Grants(
    val repositories: List<ChosenRepository>,
    val permissions: List<WritePermission>,
) {
    val rows: List<GrantRow> = grantRows(repositories, permissions)
}

@Immutable
data class ProjectsUiState(
    val phase: ProjectsPhase = ProjectsPhase.Loading,
    val projects: List<ProjectSummary> = emptyList(),
    /** A releitura que falhou com a lista à vista. */
    val stale: Boolean = false,
    /** Nula até a primeira leitura das liberações; a falha dela não esconde os projetos. */
    val grants: Grants? = null,
    val grantsFailed: Boolean = false,
    val grantProblem: String? = null,
    /** A chave da linha que está sendo removida. */
    val removing: String? = null,
    /** O que o leitor de tela anuncia: a permissão removida. */
    val announcement: String = "",
    val refreshing: Boolean = false,
) {
    /** Sem nenhuma liberação, e sem falha, a seção não aparece. */
    val showGrants: Boolean get() = grantsFailed || !grants?.rows.isNullOrEmpty()
}

/**
 * A tela "Projetos" (Configurações > Projetos, ADR 0103), como o `ProjectsScreen.tsx` do web: os projetos da pessoa, com a descrição e
 * onde está o código de cada um, o projeto novo e tudo o que o agente faz no GitHub sem perguntar (ADR 0095), numa lista só, com o
 * que se remove em cada linha. As liberações valem também para o repositório que não está em projeto nenhum: uma liberação nunca fica
 * sem lugar para se tirar. As duas leituras são separadas, e a falha de uma não esconde a outra.
 */
@HiltViewModel
class ProjectsViewModel
    @Inject
    constructor(
        private val projects: ProjectRepository,
        private val repositories: ExternalRepositoriesRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ProjectsUiState())
        val state: StateFlow<ProjectsUiState> = mutableState.asStateFlow()

        /** Sobem a cada leitura e a cada mudança: uma leitura mais velha que isso é descartada. */
        private var projectsRound = 0
        private var grantsRound = 0
        private var left = false

        init {
            viewModelScope.launch { loadAll() }
        }

        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            viewModelScope.launch {
                loadAll()
                mutableState.update { it.copy(refreshing = false) }
            }
        }

        /** "Tentar de novo" (e "Entrar de novo"): lê outra vez. Se a sessão acabou mesmo, a navegação leva ao login. */
        fun retry() {
            mutableState.update { it.copy(phase = ProjectsPhase.Loading) }
            viewModelScope.launch { loadProjects() }
            viewModelScope.launch { loadGrants() }
        }

        fun retryGrants() {
            viewModelScope.launch { loadGrants() }
        }

        /** Voltar de outra tela relê: esta ficou montada por baixo (o projeto pode ter mudado, e a liberação também). */
        fun setVisible(value: Boolean) {
            if (!value) {
                left = true
            } else if (left && mutableState.value.phase == ProjectsPhase.Ready) {
                left = false
                viewModelScope.launch { loadAll() }
            }
        }

        /** Sem confirmação, como no web: liberar de novo é um toque na chave do projeto. */
        fun remove(row: GrantRow) {
            if (mutableState.value.removing != null) return
            mutableState.update { it.copy(removing = row.key, grantProblem = null, announcement = "") }
            viewModelScope.launch {
                try {
                    val permission = row.permission
                    if (permission == null) repositories.remove(row.repository) else repositories.revoke(permission)
                    // O que acabou de sair vale mais que uma releitura começada antes.
                    grantsRound++
                    mutableState.update { state ->
                        state.copy(
                            grants =
                                state.grants?.let { grants ->
                                    Grants(
                                        repositories = grants.repositories.filter { "chosen/${it.repository}" != row.key },
                                        permissions = grants.permissions.filter { it.key() != row.key },
                                    )
                                },
                            announcement = RepositoryTexts.removed(row.action, row.repository),
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: RepositoriesSessionExpiredException) {
                    mutableState.update { it.copy(phase = ProjectsPhase.Expired) }
                } catch (_: Exception) {
                    mutableState.update { it.copy(grantProblem = RepositoryTexts.removeFailed(row.action, row.repository)) }
                } finally {
                    mutableState.update { it.copy(removing = null) }
                }
            }
        }

        private fun WritePermission.key() = "$service/$operation/$target"

        private suspend fun loadAll() =
            coroutineScope {
                launch { loadProjects() }
                launch { loadGrants() }
            }

        private suspend fun loadProjects() {
            val mine = ++projectsRound
            try {
                val list = projects.summaries()
                if (mine == projectsRound) mutableState.update { it.copy(phase = ProjectsPhase.Ready, projects = list, stale = false) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: ProjectsSessionExpiredException) {
                if (mine == projectsRound) mutableState.update { it.copy(phase = ProjectsPhase.Expired) }
            } catch (_: Exception) {
                if (mine == projectsRound) {
                    mutableState.update {
                        it.copy(
                            phase =
                                if (it.phase ==
                                    ProjectsPhase.Ready
                                ) {
                                    it.phase
                                } else {
                                    ProjectsPhase.Failed
                                },
                            stale = true,
                        )
                    }
                }
            }
        }

        private suspend fun loadGrants() {
            val mine = ++grantsRound
            try {
                val (chosen, permissions) =
                    coroutineScope {
                        val chosen = async { repositories.chosen() }
                        val permissions = async { repositories.permissions() }
                        chosen.await() to permissions.await()
                    }
                if (mine == grantsRound) mutableState.update { it.copy(grants = Grants(chosen, permissions), grantsFailed = false) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: RepositoriesSessionExpiredException) {
                if (mine == grantsRound) mutableState.update { it.copy(phase = ProjectsPhase.Expired) }
            } catch (_: Exception) {
                if (mine == grantsRound) mutableState.update { it.copy(grantsFailed = true) }
            }
        }
    }
