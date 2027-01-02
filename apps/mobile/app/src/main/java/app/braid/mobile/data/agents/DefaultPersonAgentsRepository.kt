package app.braid.mobile.data.agents

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.providers.RouterChoiceDto
import app.braid.mobile.domain.agents.AgentAccess
import app.braid.mobile.domain.agents.AgentInput
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentsException
import app.braid.mobile.domain.agents.PersonAgentsRepository
import app.braid.mobile.domain.agents.SkillText
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.SENSITIVE_DATA_CODE
import app.braid.mobile.domain.request.isServerTextRefusal
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.buildJsonObject
import retrofit2.HttpException
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
private data class RefusalDto(
    val code: String? = null,
    val error: String? = null,
)

/** O corpo da recusa só se lê uma vez; o texto do servidor só vale nas recusas que ele escreveu para a pessoa. */
private fun refusal(failure: HttpException): PersonAgentsException {
    val body =
        runCatching {
            BraidJson.decodeFromString(RefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string())
        }.getOrNull()
    val written = body?.code == SENSITIVE_DATA_CODE || isServerTextRefusal(body?.code)
    return PersonAgentsException(failure, body?.code, body?.error?.takeIf { written })
}

private suspend fun <T> failing(block: suspend () -> T): T =
    try {
        block()
    } catch (failure: HttpException) {
        throw refusal(failure)
    } catch (failure: IOException) {
        throw PersonAgentsException(failure)
    } catch (failure: SerializationException) {
        throw PersonAgentsException(failure)
    }

/** Um agente salvo de um tipo que este app não conhece não tem como entrar na tela: vale como falha. */
private fun PersonAgentDto.saved(): PersonAgent =
    toDomain() ?: throw PersonAgentsException(SerializationException("tipo de agente desconhecido: $kind"))

class DefaultPersonAgentsRepository
    @Inject
    constructor(
        private val api: PersonAgentsApi,
        private val providers: ProvidersApi,
    ) : PersonAgentsRepository {
        override suspend fun list() = failing { api.list().toDomain() }

        override suspend fun create(input: AgentInput) = failing { api.create(input.toBody()).saved() }

        override suspend fun update(
            id: String,
            input: AgentInput,
        ) = failing { api.update(id, input.toBody()).saved() }

        override suspend fun remove(id: String) =
            failing {
                val response = api.remove(id)
                if (!response.isSuccessful) throw HttpException(response)
            }

        override suspend fun setAgentModel(
            id: String,
            model: ModelSelection?,
        ) {
            failing { api.update(id, buildJsonObject { put("model", modelElement(model)) }) }
        }

        override suspend fun availableSkills(source: String) = failing { api.availableSkills(source).toDomain() }

        override suspend fun installSkill(
            source: String,
            commit: String,
            path: String,
        ) = failing { api.installSkill(InstallSkillDto(source, commit, path)).toDomain() }

        override suspend fun createSkill(text: SkillText) = failing { api.createSkill(text.toDto()).toDomain() }

        override suspend fun updateSkill(
            id: String,
            text: SkillText,
        ) = failing { api.updateSkill(id, text.toDto()).toDomain() }

        override suspend fun removeSkill(id: String) =
            failing {
                val response = api.removeSkill(id)
                if (!response.isSuccessful) throw HttpException(response)
            }

        override suspend fun skillFiles(id: String) = failing { api.skillFiles(id).toDomain() }

        override suspend fun accessFiles(access: AgentAccess) = failing { api.roleFiles(access.code).toDomain() }

        override suspend fun setRouterModel(model: ModelSelection?) {
            failing {
                if (model == null) {
                    providers.clearRouterModel()
                } else {
                    providers.setRouterModel(RouterChoiceDto(model.provider.code, model.model))
                }
            }
        }
    }

@Module
@InstallIn(SingletonComponent::class)
abstract class PersonAgentsBindings {
    @Binds
    @Singleton
    abstract fun bindPersonAgentsRepository(repository: DefaultPersonAgentsRepository): PersonAgentsRepository
}

@Module
@InstallIn(SingletonComponent::class)
object PersonAgentsProvider {
    @Provides
    @Singleton
    fun providePersonAgentsApi(clients: ApiClientFactory): PersonAgentsApi = clients.create(PersonAgentsApi::class.java)
}
