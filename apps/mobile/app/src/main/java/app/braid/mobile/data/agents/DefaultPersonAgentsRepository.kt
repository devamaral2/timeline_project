package app.braid.mobile.data.agents

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.providers.RouterChoiceDto
import app.braid.mobile.data.requests.ModelSelectionDto
import app.braid.mobile.data.requests.toDto
import app.braid.mobile.domain.agents.PersonAgentsException
import app.braid.mobile.domain.agents.PersonAgentsRepository
import app.braid.mobile.domain.request.ModelSelection
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import retrofit2.HttpException
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

private suspend fun <T> failing(block: suspend () -> T): T =
    try {
        block()
    } catch (failure: HttpException) {
        throw PersonAgentsException(failure)
    } catch (failure: IOException) {
        throw PersonAgentsException(failure)
    } catch (failure: SerializationException) {
        throw PersonAgentsException(failure)
    }

class DefaultPersonAgentsRepository
    @Inject
    constructor(
        private val api: PersonAgentsApi,
        private val providers: ProvidersApi,
    ) : PersonAgentsRepository {
        override suspend fun list() = failing { api.list().toDomain() }

        override suspend fun setAgentModel(
            id: String,
            model: ModelSelection?,
        ) = failing {
            val value = model?.let { BraidJson.encodeToJsonElement(ModelSelectionDto.serializer(), it.toDto()) } ?: JsonNull
            api.update(id, buildJsonObject { put("model", value) })
        }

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
