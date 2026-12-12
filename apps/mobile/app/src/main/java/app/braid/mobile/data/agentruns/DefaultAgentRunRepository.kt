package app.braid.mobile.data.agentruns

import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunDetail
import app.braid.mobile.domain.agentrun.AgentRunNotFoundException
import app.braid.mobile.domain.agentrun.AgentRunRepository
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
    }
