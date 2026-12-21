package app.braid.mobile.data.accesskey

import app.braid.mobile.data.http.HTTP_TOO_MANY_REQUESTS
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.domain.accesskey.AccessKey
import app.braid.mobile.domain.accesskey.AccessKeyLimitException
import app.braid.mobile.domain.accesskey.AccessKeyRepository
import app.braid.mobile.domain.accesskey.AccessKeySessionExpiredException
import app.braid.mobile.domain.accesskey.CreatedAccessKey
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import retrofit2.HttpException
import java.time.Instant
import javax.inject.Inject

/** Um 401 que a renovação não resolveu vira [AccessKeySessionExpiredException]. */
private suspend fun <T> expiring(block: suspend () -> T): T =
    try {
        block()
    } catch (failure: HttpException) {
        if (failure.code() == HTTP_UNAUTHORIZED) throw AccessKeySessionExpiredException(failure)
        throw failure
    }

class DefaultAccessKeyRepository
    @Inject
    constructor(
        private val api: AccessKeyApi,
    ) : AccessKeyRepository {
        override suspend fun list(): List<AccessKey> = expiring { api.list().keys.map { it.toDomain() } }

        override suspend fun create(
            name: String,
            expiresAt: Instant?,
        ): CreatedAccessKey =
            try {
                val body =
                    buildJsonObject {
                        put("name", name)
                        expiresAt?.let { put("expiresAt", it.toString()) }
                    }
                expiring { api.create(body).toDomain() }
            } catch (failure: HttpException) {
                if (failure.code() != HTTP_TOO_MANY_REQUESTS) throw failure
                // Como o web: a espera vem do `Retry-After`, quando o Auth o manda.
                val wait =
                    failure
                        .response()
                        ?.headers()
                        ?.get("Retry-After")
                        ?.toLongOrNull()
                throw AccessKeyLimitException(wait?.takeIf { it > 0 }, failure)
            }

        override suspend fun revoke(id: String) = expiring { api.revoke(id) }
    }
