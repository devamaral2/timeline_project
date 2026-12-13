package app.braid.mobile.data.threads

import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadNotFoundException
import app.braid.mobile.domain.thread.ThreadPage
import app.braid.mobile.domain.thread.ThreadRepository
import app.braid.mobile.domain.thread.ThreadSituation
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import retrofit2.HttpException
import javax.inject.Inject

class DefaultThreadRepository
    @Inject
    constructor(
        private val api: ThreadsApi,
    ) : ThreadRepository {
        override suspend fun page(
            limit: Int,
            cursor: String?,
        ): ThreadPage = api.page(limit, cursor).toDomain()

        // A thread de outro usuário responde 403: a tela diz só que não a encontrou.
        override suspend fun get(threadId: String): ThreadDetail = notFoundAsMissing { api.get(threadId).toDomain() }

        override suspend fun setSituation(
            threadId: String,
            situation: ThreadSituation?,
        ): ThreadDetail =
            notFoundAsMissing {
                api
                    .setSituation(
                        threadId,
                        buildJsonObject {
                            put(
                                "situation",
                                situation?.code?.let(::JsonPrimitive) ?: JsonNull,
                            )
                        },
                    ).toDomain()
            }

        private inline fun <T> notFoundAsMissing(read: () -> T): T =
            try {
                read()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) throw ThreadNotFoundException(failure)
                throw failure
            }
    }
