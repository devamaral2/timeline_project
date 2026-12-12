package app.braid.mobile.data.deploy

import app.braid.mobile.domain.deploy.DeployLogChunk
import app.braid.mobile.domain.deploy.DeployLogRead
import app.braid.mobile.domain.deploy.DeployRun
import app.braid.mobile.domain.deploy.DeployRunStatus
import app.braid.mobile.domain.deploy.DeploySession
import app.braid.mobile.domain.deploy.DeployStep
import app.braid.mobile.domain.deploy.DeployStepState
import app.braid.mobile.domain.deploy.DeployTrigger
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.OffsetDateTime

/** `deployStepSchema` (`GET /api/agent-runs/{id}/deploy`). `note` do contrato é [remark] aqui (o vocabulário do app não usa essa palavra). */
@Serializable
data class DeployStepDto(
    val id: String,
    val name: String,
    val state: String,
    val light: Boolean = false,
    val startedAt: String? = null,
    val finishedAt: String? = null,
    @SerialName("note") val remark: String? = null,
    val logBytes: Long = 0,
)

@Serializable
data class DeploySessionDto(
    val id: String,
    val title: String,
    val steps: List<DeployStepDto> = emptyList(),
)

/** `deployRunSnapshotSchema`: o instantâneo da execução, sem o texto do log. */
@Serializable
data class DeployRunDto(
    val commit: String,
    val message: String = "",
    val trigger: String,
    val startedAt: String,
    val finishedAt: String? = null,
    val status: String,
    val conclusion: String? = null,
    val sessions: List<DeploySessionDto> = emptyList(),
)

private fun parseInstant(value: String): Instant = OffsetDateTime.parse(value).toInstant()

internal fun DeployStepDto.toDomain() =
    DeployStep(
        id = id,
        name = name,
        state = DeployStepState.fromCode(state),
        light = light,
        startedAt = startedAt?.let(::parseInstant),
        finishedAt = finishedAt?.let(::parseInstant),
        remark = remark,
        logBytes = logBytes,
    )

fun DeploySessionDto.toDomain() = DeploySession(id = id, title = title, steps = steps.map { it.toDomain() })

fun DeployRunDto.toDomain() =
    DeployRun(
        commit = commit,
        message = message,
        trigger = DeployTrigger.fromCode(trigger),
        startedAt = parseInstant(startedAt),
        finishedAt = finishedAt?.let(::parseInstant),
        status = DeployRunStatus.fromCode(status),
        conclusion = conclusion,
        sessions = sessions.map { it.toDomain() },
    )

/** `deployStepLogChunkSchema`: um pedaço do log com o deslocamento em bytes e a hora em que chegou ao Braid. */
@Serializable
data class DeployLogChunkDto(
    val offset: Long,
    val bytes: Long,
    val text: String,
    val receivedAt: String,
)

/** `deployStepLogReadSchema` (`GET /api/agent-runs/{id}/deploy/steps/{stepId}/log?offset=N`). */
@Serializable
data class DeployLogReadDto(
    val chunks: List<DeployLogChunkDto> = emptyList(),
    val nextOffset: Long = 0,
    val cut: Boolean = false,
    val running: Boolean = false,
    val removed: Boolean = false,
)

fun DeployLogChunkDto.toDomain() = DeployLogChunk(offset = offset, bytes = bytes, text = text, receivedAt = parseInstant(receivedAt))

fun DeployLogReadDto.toDomain() =
    DeployLogRead(
        chunks = chunks.map { it.toDomain() },
        nextOffset = nextOffset,
        cut = cut,
        running = running,
        removed = removed,
    )
