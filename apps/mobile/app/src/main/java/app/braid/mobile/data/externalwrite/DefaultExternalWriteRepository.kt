package app.braid.mobile.data.externalwrite

import app.braid.mobile.data.externalrepositories.repositoryWarningOf
import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.domain.externalrepositories.RepositoryConfirmationException
import app.braid.mobile.domain.externalwrite.ExternalWrite
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteFilter
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import app.braid.mobile.domain.externalwrite.ExternalWriteStaleException
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import retrofit2.HttpException
import javax.inject.Inject

class DefaultExternalWriteRepository
    @Inject
    constructor(
        private val api: ExternalWritesApi,
    ) : ExternalWriteRepository {
        override suspend fun list(filter: ExternalWriteFilter): List<ExternalWrite> =
            when (filter) {
                is ExternalWriteFilter.Run -> api.list(runId = filter.runId)
                is ExternalWriteFilter.Thread -> api.list(threadId = filter.threadId)
                ExternalWriteFilter.Pending -> api.list(pending = true)
            }.requests.map { it.toDomain() }

        override suspend fun decide(
            id: String,
            decision: ExternalWriteDecision,
        ): ExternalWrite =
            try {
                when (decision) {
                    ExternalWriteDecision.Approve -> api.approve(id)
                    ExternalWriteDecision.Reject -> api.reject(id)
                    ExternalWriteDecision.Allow -> api.allow(id, buildJsonObject {})
                    ExternalWriteDecision.AllowConfirmed ->
                        api.allow(id, buildJsonObject { put("confirmed", JsonPrimitive(true)) })
                }.toDomain()
            } catch (failure: HttpException) {
                if (failure.code() != HTTP_CONFLICT) throw failure
                val warning = repositoryWarningOf(failure)
                throw if (warning != null) RepositoryConfirmationException(warning, failure) else ExternalWriteStaleException(failure)
            }
    }
