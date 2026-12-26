package app.braid.mobile.ui.externalrepositories

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.externalrepositories.ChosenRepository
import app.braid.mobile.domain.externalrepositories.ExternalRepositoriesRepository
import app.braid.mobile.domain.externalrepositories.RepositoriesSessionExpiredException
import app.braid.mobile.domain.externalrepositories.RepositoryConfirmationRequiredException
import app.braid.mobile.domain.externalrepositories.RepositoryTexts
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.externalrepositories.WritePermission
import app.braid.mobile.domain.externalrepositories.githubRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.Collator
import java.util.Locale
import javax.inject.Inject

private val NAME_ORDER: Collator = Collator.getInstance(Locale.forLanguageTag("pt-BR"))

enum class RepositoriesPhase { Loading, Ready, Failed, Expired }

/** A confirmação pedida antes de gravar o repositório público, ou o que não deu para conferir. */
@Immutable
data class PendingChoice(
    /** Como a pessoa escreveu, que é como vai à API. */
    val repository: String,
    val reason: RepositoryWarning,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

@Immutable
data class RepositoriesUiState(
    val phase: RepositoriesPhase = RepositoriesPhase.Loading,
    val repositories: List<ChosenRepository> = emptyList(),
    val permissions: List<WritePermission> = emptyList(),
    /** A releitura que falhou com as listas à vista. */
    val listError: String? = null,
    /** O que está digitado no campo `dono/nome`. */
    val draft: String = "",
    val adding: Boolean = false,
    /** Por que o digitado não entrou. */
    val problem: String? = null,
    val warning: PendingChoice? = null,
    val removeProblem: String? = null,
    val permissionProblem: String? = null,
    /** O que o leitor de tela anuncia: repositório escolhido ou removido, permissão removida. */
    val announcement: String = "",
    val refreshing: Boolean = false,
) {
    /** Remover a permissão não faz o agente voltar a perguntar: o repositório escolhido também a libera. */
    fun stillChosen(permission: WritePermission): Boolean = permission.freeLine && repositories.any { it.repository == permission.target }
}

/**
 * A tela "Repositórios" (Configurações > Repositórios), como o `RepositoriesScreen.tsx` do web: onde o agente trabalha
 * sozinho no GitHub e o que a pessoa sempre permitiu (ADR 0095). As duas listas são lidas juntas, ao abrir, ao puxar e ao
 * voltar de outra tela.
 */
@HiltViewModel
class RepositoriesViewModel
    @Inject
    constructor(
        private val repositories: ExternalRepositoriesRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(RepositoriesUiState())
        val state: StateFlow<RepositoriesUiState> = mutableState.asStateFlow()

        private var left = false

        /** Sobe a cada leitura e a cada mudança: uma leitura mais velha que isso é descartada. */
        private var round = 0

        init {
            viewModelScope.launch { load() }
        }

        fun refresh() {
            mutableState.update { it.copy(refreshing = true) }
            viewModelScope.launch {
                load()
                mutableState.update { it.copy(refreshing = false) }
            }
        }

        /** "Tentar de novo" e "Entrar de novo": lê as listas outra vez. Se a sessão acabou mesmo, a navegação leva ao login. */
        fun retry() {
            mutableState.update { it.copy(phase = RepositoriesPhase.Loading) }
            viewModelScope.launch { load() }
        }

        /** Voltar de outra tela relê: esta ficou montada por baixo. */
        fun setVisible(value: Boolean) {
            if (!value) {
                left = true
            } else if (left && mutableState.value.phase == RepositoriesPhase.Ready) {
                left = false
                viewModelScope.launch { load() }
            }
        }

        fun type(value: String) {
            mutableState.update { it.copy(draft = value, problem = null) }
        }

        fun submit() {
            val current = mutableState.value
            val value = current.draft.trim()
            if (current.adding || value.isEmpty()) return
            val parts = value.split("/")
            if (parts.size != 2 || githubRepository(parts[0], parts[1]) == null) {
                mutableState.update { it.copy(problem = RepositoryTexts.INVALID) }
                return
            }
            mutableState.update { it.copy(adding = true, problem = null, announcement = "") }
            viewModelScope.launch {
                try {
                    chosen(repositories.choose(value, confirmed = false))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (refusal: RepositoryConfirmationRequiredException) {
                    mutableState.update { it.copy(warning = PendingChoice(value, refusal.reason)) }
                } catch (_: RepositoriesSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(problem = RepositoryTexts.ADD_FAILED) }
                } finally {
                    mutableState.update { it.copy(adding = false) }
                }
            }
        }

        fun confirm() {
            val warning = mutableState.value.warning ?: return
            if (warning.busy) return
            mutableState.update { it.copy(warning = warning.copy(busy = true, failed = false)) }
            viewModelScope.launch {
                try {
                    chosen(repositories.choose(warning.repository, confirmed = true))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: RepositoriesSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(warning = warning.copy(busy = false, failed = true)) }
                }
            }
        }

        fun cancelWarning() {
            mutableState.update { if (it.warning?.busy == true) it else it.copy(warning = null) }
        }

        /** Sem confirmação, como no web: escolher de novo é um toque. */
        fun remove(repository: String) {
            mutableState.update { it.copy(removeProblem = null, announcement = "") }
            viewModelScope.launch {
                try {
                    repositories.remove(repository)
                    round++
                    mutableState.update { state ->
                        state.copy(
                            repositories = state.repositories.filter { it.repository != repository },
                            announcement = RepositoryTexts.removed(repository),
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: RepositoriesSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(removeProblem = RepositoryTexts.removeFailed(repository)) }
                }
            }
        }

        fun revoke(permission: WritePermission) {
            val action = permission.action
            val target = permission.target
            mutableState.update { it.copy(permissionProblem = null, announcement = "") }
            viewModelScope.launch {
                try {
                    repositories.revoke(permission)
                    round++
                    mutableState.update { state ->
                        state.copy(
                            // Pela chave, não pela instância: uma releitura troca os objetos.
                            permissions =
                                state.permissions.filterNot {
                                    it.service == permission.service && it.operation == permission.operation && it.target == target
                                },
                            announcement =
                                if (state.stillChosen(permission)) {
                                    RepositoryTexts.permissionRemovedStillChosen(action, target)
                                } else {
                                    RepositoryTexts.permissionRemoved(action, target)
                                },
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: RepositoriesSessionExpiredException) {
                    expire()
                } catch (_: Exception) {
                    mutableState.update { it.copy(permissionProblem = RepositoryTexts.removePermissionFailed(action, target)) }
                }
            }
        }

        private fun chosen(saved: ChosenRepository) {
            // O que acabou de mudar vale mais que uma releitura começada antes.
            round++
            mutableState.update { state ->
                state.copy(
                    repositories =
                        (state.repositories.filter { it.repository != saved.repository } + saved)
                            .sortedWith { left, right -> NAME_ORDER.compare(left.repository, right.repository) },
                    draft = "",
                    warning = null,
                    announcement = RepositoryTexts.added(saved.repository),
                )
            }
        }

        private fun expire() {
            mutableState.update { it.copy(phase = RepositoriesPhase.Expired, warning = null) }
        }

        private suspend fun load() {
            val started = ++round
            try {
                val (chosen, permissions) =
                    coroutineScope {
                        val chosen = async { repositories.chosen() }
                        val permissions = async { repositories.permissions() }
                        chosen.await() to permissions.await()
                    }
                if (started == round) {
                    mutableState.update {
                        it.copy(phase = RepositoriesPhase.Ready, repositories = chosen, permissions = permissions, listError = null)
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: RepositoriesSessionExpiredException) {
                if (started == round) mutableState.update { it.copy(phase = RepositoriesPhase.Expired) }
            } catch (_: Exception) {
                if (started == round) {
                    mutableState.update {
                        it.copy(
                            phase = if (it.phase == RepositoriesPhase.Ready) it.phase else RepositoriesPhase.Failed,
                            listError = RepositoryTexts.LIST_FAILURE,
                        )
                    }
                }
            }
        }
    }
