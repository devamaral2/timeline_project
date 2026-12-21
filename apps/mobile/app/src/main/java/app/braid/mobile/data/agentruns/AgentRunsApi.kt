package app.braid.mobile.data.agentruns

import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunDetail
import app.braid.mobile.domain.agentrun.AgentRunMeta
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.agentrun.RunUpdate
import app.braid.mobile.domain.agentrun.RunUpdatesPage
import app.braid.mobile.domain.computer.usesComputerScreen
import app.braid.mobile.domain.task.TaskSituation
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PUT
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

    /** `GET /api/agent-runs/{runId}/updates`: uma página do log depois do cursor `after`; 404 se não existe e 403 se é de outro usuário. */
    @GET("api/agent-runs/{runId}/updates")
    suspend fun updates(
        @Path("runId") runId: String,
        @Query("after") after: Long,
        @Query("limit") limit: Int,
    ): AgentRunUpdatesPageDto

    /**
     * `PUT /api/agent-runs/{runId}/situation` (`{"situation": "to_review" | "bookmarked" | "reviewed"}`): grava a decisão na thread da
     * execução (Para revisar: Aguardando revisão, Reservadas: Reservados, Revisadas: sem situação). Responde a execução, sem o projeto;
     * 404 se não existe, 403 se é de outro usuário e 409 enquanto a fila ou o worker a conduz.
     */
    @PUT("api/agent-runs/{runId}/situation")
    suspend fun setSituation(
        @Path("runId") runId: String,
        @Body body: JsonObject,
        @Query(ACCEPT_STATUS_QUERY) acceptStatus: String = ACCEPT_AWAITING_USER,
    ): AgentRunDto
}

/**
 * O app conhece `awaiting_user` (ADR 0046): sem este parâmetro a API o traduziria para "concluída, fase waiting", que é o que os
 * clientes publicados antes do status leem. O web manda o mesmo (`KNOWS_AWAITING_USER`).
 */
const val ACCEPT_STATUS_QUERY = "acceptStatus"
const val ACCEPT_AWAITING_USER = "awaiting_user"

/** `agentRunUpdateSchema`: só o que a conversa lê; `data` é a forma que o `type` diz. */
@Serializable
data class AgentRunUpdateDto(
    val seq: Long,
    val type: String,
    val data: JsonElement? = null,
)

/** `agentRunUpdatesPageSchema`. */
@Serializable
data class AgentRunUpdatesPageDto(
    val items: List<AgentRunUpdateDto> = emptyList(),
    val cursor: Long = 0,
    val finished: Boolean = false,
)

private fun JsonElement?.field(key: String): String? =
    (this as? JsonObject)
        ?.get(key)
        ?.let {
            it as? JsonPrimitive
        }?.takeIf { it.isString }
        ?.content

private fun JsonElement?.number(key: String): Int? =
    ((this as? JsonObject)?.get(key) as? JsonPrimitive)
        ?.takeUnless {
            it.isString
        }?.intOrNull

fun AgentRunUpdateDto.toDomain() =
    RunUpdate(
        seq = seq,
        type = type,
        role = data.field("role"),
        text = data.field("text"),
        delta = data.field("delta"),
        usesScreen =
            type == "tool.started" &&
                usesComputerScreen(data.field("name").orEmpty(), (data as? JsonObject)?.get("args")?.toString()),
        state = data.field("state"),
        awake = data.number("awake"),
        max = data.number("max"),
    )

fun AgentRunUpdatesPageDto.toDomain() = RunUpdatesPage(items.map { it.toDomain() }, cursor, finished)

/** `agentRunMetaSchema`: só as chaves que o app lê; as outras o `BraidJson` ignora. */
@Serializable
data class AgentRunMetaDto(
    val title: String? = null,
    val url: String? = null,
    val scheduledTaskId: String? = null,
    val attempt: Int? = null,
    val situation: String? = null,
    val askUser: AskUserDto? = null,
)

/** `meta.askUser`: só o texto da pergunta. */
@Serializable
data class AskUserDto(
    val question: String,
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
    /** `result` é livre; o app só lê `text`, quando é uma frase. */
    val result: JsonElement? = null,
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
        meta =
            AgentRunMeta(
                meta.title,
                meta.url,
                meta.scheduledTaskId,
                meta.attempt,
                TaskSituation.fromCode(meta.situation),
                meta.askUser?.question,
            ),
        resultText = result.field("text"),
    )

fun AgentRunDetailDto.toDomain() =
    AgentRunDetail(
        run =
            AgentRunDto(id, kind, status, prompt, projectId, error, createdAt, startedAt, finishedAt, phase, conversationId, meta)
                .toDomain(),
        project = project?.toDomain(),
    )
