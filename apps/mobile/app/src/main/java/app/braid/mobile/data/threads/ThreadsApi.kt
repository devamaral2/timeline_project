package app.braid.mobile.data.threads

import app.braid.mobile.data.agentruns.AgentRunDto
import app.braid.mobile.data.agentruns.toDomain
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadPage
import app.braid.mobile.domain.thread.ThreadSituation
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import java.time.Instant
import java.time.OffsetDateTime

interface ThreadsApi {
    /** `GET /api/threads`: uma página, da atividade mais recente para a mais antiga. */
    @GET("api/threads")
    suspend fun page(
        @Query("limit") limit: Int,
        @Query("cursor") cursor: String? = null,
    ): ThreadPageDto

    /** `GET /api/threads/{threadId}`: a thread com as execuções; 404 se não existe e 403 se é de outro usuário. */
    @GET("api/threads/{threadId}")
    suspend fun get(
        @Path("threadId") threadId: String,
    ): ThreadDetailDto

    /**
     * `PUT /api/threads/{threadId}/situation` (`{"situation": "awaiting_review" | "reserved" | "finished" | null}`): decide a
     * thread, ou a limpa com `null` (o `JsonNull` vai no corpo: o `BraidJson` omitiria um campo nulo). Responde a thread como ficou.
     */
    @PUT("api/threads/{threadId}/situation")
    suspend fun setSituation(
        @Path("threadId") threadId: String,
        @Body body: JsonObject,
    ): ThreadDetailDto
}

/** `threadLastRunSchema`: só o que o app lê. */
@Serializable
data class ThreadLastRunDto(
    val id: String,
    val kind: String,
    val status: String,
    val phase: String? = null,
)

/** `threadSchema`. */
@Serializable
data class ThreadDto(
    val id: String,
    val kind: String,
    val title: String? = null,
    val projectId: String,
    val situation: String? = null,
    val status: String? = null,
    val phase: String? = null,
    val lastRun: ThreadLastRunDto? = null,
    val runCount: Int = 0,
    val createdAt: String,
    val updatedAt: String,
)

/** `threadPageSchema`. */
@Serializable
data class ThreadPageDto(
    val items: List<ThreadDto>,
    val nextCursor: String? = null,
)

/** `threadDetailSchema`: a thread com as execuções. */
@Serializable
data class ThreadDetailDto(
    val id: String,
    val kind: String,
    val title: String? = null,
    val projectId: String,
    val situation: String? = null,
    val status: String? = null,
    val phase: String? = null,
    val lastRun: ThreadLastRunDto? = null,
    val runCount: Int = 0,
    val createdAt: String,
    val updatedAt: String,
    val runs: List<AgentRunDto> = emptyList(),
)

private fun parseInstant(value: String): Instant = OffsetDateTime.parse(value).toInstant()

fun ThreadDto.toDomain() =
    Thread(
        id = id,
        kind = kind,
        title = title,
        projectId = projectId,
        situation = ThreadSituation.fromCode(situation),
        status = status?.let(AgentRunStatus::fromCode),
        phase = phase?.takeIf { it.isNotEmpty() },
        lastRunKind = lastRun?.kind,
        lastRunId = lastRun?.id,
        runCount = runCount,
        createdAt = parseInstant(createdAt),
        updatedAt = parseInstant(updatedAt),
    )

fun ThreadPageDto.toDomain() = ThreadPage(items.map { it.toDomain() }, nextCursor)

fun ThreadDetailDto.toDomain() =
    ThreadDetail(
        thread = ThreadDto(id, kind, title, projectId, situation, status, phase, lastRun, runCount, createdAt, updatedAt).toDomain(),
        runs = runs.map { it.toDomain() },
    )
