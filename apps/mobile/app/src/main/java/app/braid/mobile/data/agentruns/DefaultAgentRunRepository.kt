package app.braid.mobile.data.agentruns

import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunDetail
import app.braid.mobile.domain.agentrun.AgentRunNotFoundException
import app.braid.mobile.domain.agentrun.AgentRunRepository
import app.braid.mobile.domain.agentrun.RunUpdatesPage
import app.braid.mobile.domain.task.TaskSituation
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import retrofit2.HttpException
import javax.inject.Inject

class DefaultAgentRunRepository
    @Inject
    constructor(
        private val api: AgentRunsApi,
    ) : AgentRunRepository {
        override suspend fun list(limit: Int): List<AgentRun> = api.list(limit).map { it.toDomain() }

        // A execução de outro usuário responde 403: a tela diz só que não a encontrou.
        override suspend fun get(runId: String): AgentRunDetail =
            try {
                api.get(runId).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) throw AgentRunNotFoundException(failure)
                throw failure
            }

        // A decisão vale para a thread da execução; a de outro usuário (403) ou inexistente (404) é "não encontrada", e o 409 (ainda anda) sobe.
        override suspend fun setSituation(
            runId: String,
            situation: TaskSituation,
        ): AgentRun =
            try {
                api.setSituation(runId, buildJsonObject { put("situation", JsonPrimitive(situation.code)) }).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) throw AgentRunNotFoundException(failure)
                throw failure
            }

        // O log de outra execução (404) ou de outro usuário (403) é o mesmo "não encontrada" do detalhe.
        override suspend fun updates(
            runId: String,
            after: Long,
            limit: Int,
        ): RunUpdatesPage =
            try {
                api.updates(runId, after, limit).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) throw AgentRunNotFoundException(failure)
                throw failure
            }
    }
