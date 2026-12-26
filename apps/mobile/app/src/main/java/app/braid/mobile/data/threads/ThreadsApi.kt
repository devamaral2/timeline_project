package app.braid.mobile.data.threads

import app.braid.mobile.data.agentruns.AgentRunDto
import app.braid.mobile.data.agentruns.toDomain
import app.braid.mobile.data.requests.LocalResponderDto
import app.braid.mobile.data.tasks.ScheduleDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadPage
import app.braid.mobile.domain.thread.ThreadSchedule
import app.braid.mobile.domain.thread.ThreadScheduleDetail
import app.braid.mobile.domain.thread.ThreadScheduleMode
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

    /** `GET /api/threads/{threadId}`: a thread com as execuções; 404 se não existe ou é de outro usuário. */
    @GET("api/threads/{threadId}")
    suspend fun get(
        @Path("threadId") threadId: String,
    ): ThreadDetailDto

    /**
     * `PUT /api/threads/{threadId}/situation` (`{"situation": "awaiting_review" | "reserved" | "finished"}`): decide a thread.
     * Responde a thread como ficou; 409 quando ela tem agendamento em pé (a saída é cancelar a rotina).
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

/** `threadScheduleSchema`. */
@Serializable
data class ThreadScheduleDto(
    val mode: String,
    val nextRunAt: String? = null,
    val awaitingActivation: Boolean,
)

/** `threadScheduleDetailSchema`: `description` é a instrução da rotina, e `rule` a regra de quando ela dispara. */
@Serializable
data class ThreadScheduleDetailDto(
    val mode: String,
    val nextRunAt: String? = null,
    val rule: ScheduleDto? = null,
    val description: String = "",
    val agentName: String = "",
    val awaitingActivation: Boolean,
)

/** `threadSchema`. */
@Serializable
data class ThreadDto(
    val id: String,
    val kind: String,
    val title: String? = null,
    val projectId: String,
    val situation: String? = null,
    val schedule: ThreadScheduleDto? = null,
    val status: String? = null,
    val phase: String? = null,
    val lastRun: ThreadLastRunDto? = null,
    val runCount: Int = 0,
    val createdAt: String,
    val updatedAt: String,
    val local: LocalResponderDto? = null,
)

/** `threadPageSchema`. */
@Serializable
data class ThreadPageDto(
    val items: List<ThreadDto>,
    val nextCursor: String? = null,
)

/** `threadDetailSchema`: a thread com as execuções e o agendamento por extenso. */
@Serializable
data class ThreadDetailDto(
    val id: String,
    val kind: String,
    val title: String? = null,
    val projectId: String,
    val situation: String? = null,
    val schedule: ThreadScheduleDetailDto? = null,
    val status: String? = null,
    val phase: String? = null,
    val lastRun: ThreadLastRunDto? = null,
    val runCount: Int = 0,
    val createdAt: String,
    val updatedAt: String,
    val local: LocalResponderDto? = null,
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
        schedule =
            schedule?.let {
                ThreadSchedule(
                    ThreadScheduleMode.fromCode(it.mode),
                    it.nextRunAt?.let(::parseInstant),
                    it.awaitingActivation,
                )
            },
        status = status?.let(AgentRunStatus::fromCode),
        phase = phase?.takeIf { it.isNotEmpty() },
        lastRunKind = lastRun?.kind,
        lastRunId = lastRun?.id,
        runCount = runCount,
        createdAt = parseInstant(createdAt),
        updatedAt = parseInstant(updatedAt),
        local = local?.toDomain(),
    )

fun ThreadPageDto.toDomain() = ThreadPage(items.map { it.toDomain() }, nextCursor)

fun ThreadDetailDto.toDomain(): ThreadDetail {
    val mode = schedule?.let { ThreadScheduleMode.fromCode(it.mode) }
    val thread =
        ThreadDto(
            id = id,
            kind = kind,
            title = title,
            projectId = projectId,
            situation = situation,
            schedule = schedule?.let { ThreadScheduleDto(it.mode, it.nextRunAt, it.awaitingActivation) },
            status = status,
            phase = phase,
            lastRun = lastRun,
            local = local,
            runCount = runCount,
            createdAt = createdAt,
            updatedAt = updatedAt,
        ).toDomain()
    return ThreadDetail(
        thread = thread,
        runs = runs.map { it.toDomain() },
        schedule =
            schedule?.let {
                ThreadScheduleDetail(
                    mode = checkNotNull(mode),
                    nextRunAt = it.nextRunAt?.let(::parseInstant),
                    rule = it.rule?.toDomain(),
                    instruction = it.description,
                    agentName = it.agentName,
                    awaitingActivation = it.awaitingActivation,
                )
            },
    )
}
