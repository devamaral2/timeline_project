package app.braid.mobile.data.externalrepositories

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.domain.externalrepositories.ChosenRepository
import app.braid.mobile.domain.externalrepositories.ExternalRepositoriesRepository
import app.braid.mobile.domain.externalrepositories.RepositoriesSessionExpiredException
import app.braid.mobile.domain.externalrepositories.RepositoryConfirmationRequiredException
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.externalrepositories.WritePermission
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import retrofit2.HttpException
import javax.inject.Inject

/** Os `code` dos 409 que só pedem o aviso (`PUBLIC_REPOSITORY_CODE` e `UNKNOWN_REPOSITORY_VISIBILITY_CODE`). */
private val WARNINGS =
    mapOf(
        "public_repository" to RepositoryWarning.Public,
        "repository_visibility_unknown" to RepositoryWarning.Unknown,
    )

@Serializable
private data class RepositoryRefusalDto(
    val code: String? = null,
)

private fun warning(failure: HttpException): RepositoryWarning? {
    if (failure.code() != HTTP_CONFLICT) return null
    val refusal =
        runCatching {
            BraidJson.decodeFromString(RepositoryRefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string())
        }.getOrNull()
    return WARNINGS[refusal?.code]
}

/** Um 401 que a renovação não resolveu vira [RepositoriesSessionExpiredException]. */
private suspend fun <T> expiring(block: suspend () -> T): T =
    try {
        block()
    } catch (failure: HttpException) {
        if (failure.code() == HTTP_UNAUTHORIZED) throw RepositoriesSessionExpiredException(failure)
        throw failure
    }

class DefaultExternalRepositoriesRepository
    @Inject
    constructor(
        private val api: ExternalRepositoriesApi,
    ) : ExternalRepositoriesRepository {
        override suspend fun chosen(): List<ChosenRepository> = expiring { api.repositories().repositories.map { it.toDomain() } }

        override suspend fun permissions(): List<WritePermission> = expiring { api.permissions().permissions.map { it.toDomain() } }

        override suspend fun choose(
            repository: String,
            confirmed: Boolean,
        ): ChosenRepository {
            val (owner, name) = repository.split("/")
            val body = buildJsonObject { if (confirmed) put("confirmed", true) }
            return try {
                expiring { api.choose(owner, name, body).toDomain() }
            } catch (failure: HttpException) {
                throw warning(failure)?.let { RepositoryConfirmationRequiredException(it, failure) } ?: failure
            }
        }

        override suspend fun remove(repository: String) {
            val (owner, name) = repository.split("/")
            expiring { api.remove(owner, name) }
        }

        override suspend fun revoke(permission: WritePermission) {
            val (owner, name) = permission.target.split("/")
            expiring { api.revoke(permission.service, permission.operation, owner, name) }
        }
    }
