package app.braid.mobile.data.agentruns

import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunDetail
import app.braid.mobile.domain.agentrun.AgentRunMeta
import app.braid.mobile.domain.agentrun.AgentRunStatus
import kotlinx.serialization.Serializable
import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query
import java.time.Instant
import java.time.OffsetDateTime

interface AgentRunsApi {
    /** `GET /api/agent-runs`: as execuções do usuário, da mais nova para a mais antiga. */
    @GET("api/agent-runs")
    suspend fun list(
        @Query("limit") limit: Int,
        @Query(ACCEPT_STATUS_QUERY) acceptStatus: String = ACCEPT_AWAITING_USER,
    ): List<AgentRunDto>

    /** `GET /api/agent-runs/{runId}`: a execução com o projeto; 404 se não existe e 403 se é de outro usuário. */
    @GET("api/agent-runs/{runId}")
    suspend fun get(
        @Path("runId") runId: String,
        @Query(ACCEPT_STATUS_QUERY) acceptStatus: String = ACCEPT_AWAITING_USER,
    ): AgentRunDetailDto
}

/**
 * O app conhece `awaiting_user` (ADR 0046): sem este parâmetro a API o traduziria para "concluída, fase waiting", que é o que os
 * clientes publicados antes do status leem. O web manda o mesmo (`KNOWS_AWAITING_USER`).
 */
const val ACCEPT_STATUS_QUERY = "acceptStatus"
const val ACCEPT_AWAITING_USER = "awaiting_user"

/** `agentRunMetaSchema`: só as chaves que o app lê; as outras o `BraidJson` ignora. */
@Serializable
data class AgentRunMetaDto(
    val title: String? = null,
    val url: String? = null,
    val scheduledTaskId: String? = null,
    val attempt: Int? = null,
)

/** `agentRunSchema`. */
@Serializable
data class AgentRunDto(
    val id: String,
    val kind: String,
    val status: String,
    val prompt: String = "",
    val projectId: String? = null,
    val error: String? = null,
    val createdAt: String,
    val startedAt: String? = null,
    val finishedAt: String? = null,
    val phase: String? = null,
    val conversationId: String? = null,
    val meta: AgentRunMetaDto = AgentRunMetaDto(),
)

/** `agentRunDetailSchema`: a execução com o projeto; as tarefas e os artefatos que ela criou ficam de fora. */
@Serializable
data class AgentRunDetailDto(
    val id: String,
    val kind: String,
    val status: String,
    val prompt: String = "",
    val projectId: String? = null,
    val error: String? = null,
    val createdAt: String,
    val startedAt: String? = null,
    val finishedAt: String? = null,
    val phase: String? = null,
    val conversationId: String? = null,
    val meta: AgentRunMetaDto = AgentRunMetaDto(),
    val project: ProjectDto? = null,
)

private fun parseInstant(value: String): Instant = OffsetDateTime.parse(value).toInstant()

fun AgentRunDto.toDomain() =
    AgentRun(
        id = id,
        kind = kind,
        status = AgentRunStatus.fromCode(status),
        prompt = prompt,
        projectId = projectId,
        error = error,
        createdAt = parseInstant(createdAt),
        startedAt = startedAt?.let(::parseInstant),
        finishedAt = finishedAt?.let(::parseInstant),
        phase = phase?.takeIf { it.isNotEmpty() },
        conversationId = conversationId,
        meta = AgentRunMeta(meta.title, meta.url, meta.scheduledTaskId, meta.attempt),
    )

fun AgentRunDetailDto.toDomain() =
    AgentRunDetail(
        run =
            AgentRunDto(id, kind, status, prompt, projectId, error, createdAt, startedAt, finishedAt, phase, conversationId, meta)
                .toDomain(),
        project = project?.toDomain(),
    )
