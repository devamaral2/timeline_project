package app.braid.mobile.data.tasks

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_BAD_REQUEST
import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_UNPROCESSABLE
import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.task.AgentOption
import app.braid.mobile.domain.task.InvalidInputException
import app.braid.mobile.domain.task.RunAlreadyOpenException
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduleNotFoundException
import app.braid.mobile.domain.task.ScheduledForbiddenException
import app.braid.mobile.domain.task.ScheduledKeySpentException
import app.braid.mobile.domain.task.ScheduledLimitException
import app.braid.mobile.domain.task.ScheduledRun
import app.braid.mobile.domain.task.ScheduledSendPendingException
import app.braid.mobile.domain.task.ScheduledTask
import app.braid.mobile.domain.task.ScheduledTaskInput
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskChanges
import app.braid.mobile.domain.task.TaskStatus
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import java.time.Instant
import java.time.OffsetDateTime
import javax.inject.Inject

/** `scheduledTaskSchema`: do cartão, o detalhe lê o status, o nome, a instrução e o projeto gravados. */
@Serializable
data class ScheduledTaskDto(
    val status: String? = null,
    val name: String,
    val description: String,
    val project: ProjectDto,
    val updatedAt: String? = null,
    val schedule: ScheduleDto,
    val runs: List<ScheduledRunDto> = emptyList(),
    val nextRunAt: String? = null,
    val agent: String? = null,
)

@Serializable
data class ScheduledRunDto(
    val id: String,
    val status: String,
    val attempt: Int,
    val startedAt: String? = null,
    val finishedAt: String? = null,
)

@Serializable
data class RunStartedDto(
    val runId: String,
)

/** O corpo da edição só do agendamento. */
@Serializable
data class ScheduleChangeDto(
    val schedule: ScheduleDto,
)

/** `createScheduledTaskInputSchema`: o corpo da criação e da edição por inteiro. Sem projeto, o campo não vai. */
@Serializable
data class ScheduledTaskInputDto(
    val name: String,
    val description: String,
    val projectId: String? = null,
    val agent: String? = null,
    val schedule: ScheduleDto,
)

/** `agentOptionsSchema` (`GET /api/requests/agents`): os perfis que a pessoa pode escolher, com o rótulo de cada um. */
@Serializable
data class AgentOptionsDto(
    val agents: List<AgentOptionDto> = emptyList(),
)

@Serializable
data class AgentOptionDto(
    val name: String,
    val label: String,
)

@Serializable
data class ScheduledTaskCreatedDto(
    val taskId: String,
)

/** O corpo de uma recusa: o `code` separa as de mesmo status. */
@Serializable
private data class RefusalDto(
    val code: String? = null,
)

/** O `code` do 409 de quem já tem o máximo de tarefas agendadas ativas (`SCHEDULED_LIMIT_CODE` do contrato). */
private const val SCHEDULED_LIMIT_CODE = "scheduled_limit"

private fun parseInstant(value: String): Instant = OffsetDateTime.parse(value).toInstant()

fun ScheduledTaskDto.toDomain() =
    ScheduledTask(
        status = status?.let(TaskStatus::fromCode),
        schedule = schedule.toDomain(),
        runs =
            runs.map { run ->
                ScheduledRun(
                    id = run.id,
                    status = TaskStatus.fromCode(run.status),
                    attempt = run.attempt,
                    startedAt = run.startedAt?.let(::parseInstant),
                    finishedAt = run.finishedAt?.let(::parseInstant),
                )
            },
        nextRunAt = nextRunAt?.let(::parseInstant),
        name = name,
        description = description,
        project = project.toDomain(),
        updatedAt = updatedAt?.let(::parseInstant),
        agent = agent,
    )

private fun Schedule.toDto() = ScheduleDto(mode.code, date, time, frequency.code, interval, weekdays, monthDay, expression, timeZone)

private fun ScheduledTaskInput.toDto() = ScheduledTaskInputDto(name, description, projectId, agent, schedule.toDto())

/** O que a recusa de uma gravação diz à tela; um status sem tradução segue como veio. */
private fun refusal(failure: HttpException): Exception =
    when (failure.code()) {
        HTTP_CONFLICT ->
            if (codeOf(failure) == SCHEDULED_LIMIT_CODE) ScheduledLimitException(failure) else ScheduledSendPendingException(failure)
        HTTP_FORBIDDEN -> ScheduledForbiddenException(failure)
        HTTP_NOT_FOUND -> ScheduleNotFoundException(failure)
        HTTP_BAD_REQUEST -> InvalidInputException(failure)
        HTTP_UNPROCESSABLE -> ScheduledKeySpentException(failure)
        else -> failure
    }

private fun codeOf(failure: HttpException): String? =
    runCatching {
        BraidJson.decodeFromString(RefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string()).code
    }.getOrNull()

class DefaultScheduledTaskRepository
    @Inject
    constructor(
        private val api: ScheduledTasksApi,
        private val changes: TaskChanges = TaskChanges(),
    ) : ScheduledTaskRepository {
        override suspend fun scheduled(taskId: String): ScheduledTask =
            try {
                api.scheduled(taskId).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND) throw ScheduleNotFoundException(failure)
                throw failure
            }

        override suspend fun runNow(
            taskId: String,
            idempotencyKey: String,
        ) {
            try {
                api.runNow(taskId, idempotencyKey)
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_CONFLICT) throw RunAlreadyOpenException(failure)
                throw failure
            }
        }

        override suspend fun create(
            input: ScheduledTaskInput,
            idempotencyKey: String,
        ) = write { api.create(idempotencyKey, input.toDto()) }

        override suspend fun update(
            taskId: String,
            input: ScheduledTaskInput,
        ) = write { api.update(taskId, input.toDto()) }

        override suspend fun updateSchedule(
            taskId: String,
            schedule: Schedule,
        ) = write { api.updateSchedule(taskId, ScheduleChangeDto(schedule.toDto())) }

        override suspend fun agentOptions(): List<AgentOption> = api.agents().agents.map { AgentOption(it.name, it.label) }

        override suspend fun delete(taskId: String) = write { api.delete(taskId) }

        /** Uma gravação: a que dá certo avisa que as tarefas mudaram. */
        private suspend fun write(call: suspend () -> Any) {
            try {
                call()
                changes.notifyChanged()
            } catch (failure: HttpException) {
                throw refusal(failure)
            }
        }
    }
