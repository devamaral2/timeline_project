package app.braid.mobile.data.tasks

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_BAD_REQUEST
import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_TOO_MANY_REQUESTS
import app.braid.mobile.data.http.HTTP_UNPROCESSABLE
import app.braid.mobile.data.http.sensitiveRefusalText
import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.request.OPEN_RUN_LIMIT_CODE
import app.braid.mobile.domain.request.agentFailureText
import app.braid.mobile.domain.request.isServerTextRefusal
import app.braid.mobile.domain.task.InvalidInputException
import app.braid.mobile.domain.task.RunAlreadyOpenException
import app.braid.mobile.domain.task.RunFreeRefusedException
import app.braid.mobile.domain.task.RunLimitRefusedException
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
    val id: String,
    val status: String? = null,
    val name: String,
    val description: String,
    val project: ProjectDto,
    val updatedAt: String? = null,
    val schedule: ScheduleDto,
    val runs: List<ScheduledRunDto> = emptyList(),
    val nextRunAt: String? = null,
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
    val schedule: ScheduleDto,
)

@Serializable
data class ScheduledTaskCreatedDto(
    val taskId: String,
)

/** O corpo de uma recusa: o `code` separa as de mesmo status. */
@Serializable
private data class RefusalDto(
    val code: String? = null,
    /** O texto que o servidor escreveu para a pessoa (o fim do uso grátis diz o total). */
    val error: String? = null,
)

/** O `code` do 409 de quem já tem o máximo de tarefas agendadas ativas (`SCHEDULED_LIMIT_CODE` do contrato). */
private const val SCHEDULED_LIMIT_CODE = "scheduled_limit"

private fun parseInstant(value: String): Instant = OffsetDateTime.parse(value).toInstant()

fun ScheduledTaskDto.toDomain() =
    ScheduledTask(
        id = id,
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
    )

private fun Schedule.toDto() = ScheduleDto(mode.code, date, time, frequency.code, interval, weekdays, monthDay, expression, timeZone)

private fun ScheduledTaskInput.toDto() = ScheduledTaskInputDto(name, description, projectId, schedule.toDto())

/** O que a recusa de uma gravação diz à tela; um status sem tradução segue como veio. */
private fun refusal(failure: HttpException): Exception =
    when (failure.code()) {
        HTTP_CONFLICT ->
            if (codeOf(failure) == SCHEDULED_LIMIT_CODE) ScheduledLimitException(failure) else ScheduledSendPendingException(failure)
        HTTP_FORBIDDEN -> ScheduledForbiddenException(failure)
        HTTP_NOT_FOUND -> ScheduleNotFoundException(failure)
        HTTP_BAD_REQUEST -> InvalidInputException(failure, sensitiveRefusalText(failure))
        HTTP_UNPROCESSABLE -> ScheduledKeySpentException(failure)
        else -> failure
    }

private fun refusalOf(failure: HttpException): RefusalDto? =
    runCatching {
        BraidJson.decodeFromString(RefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string())
    }.getOrNull()

private fun codeOf(failure: HttpException): String? = refusalOf(failure)?.code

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

        override suspend fun list(): List<ScheduledTask> = api.list().map { it.toDomain() }

        override suspend fun activate(taskId: String) = write { api.activate(taskId) }

        override suspend fun runNow(
            taskId: String,
            idempotencyKey: String,
        ): String =
            try {
                api.runNow(taskId, idempotencyKey).runId
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_CONFLICT) throw RunAlreadyOpenException(failure)
                if (failure.code() == HTTP_FORBIDDEN || failure.code() == HTTP_TOO_MANY_REQUESTS) {
                    // O fim do uso grátis, o modelo só do administrador e os pedidos demais em andamento: o corpo diz o motivo;
                    // outra recusa segue como falha comum.
                    val refusal = refusalOf(failure)
                    if (isServerTextRefusal(refusal?.code)) {
                        val text = refusal?.error ?: agentFailureText(refusal?.code)
                        if (refusal?.code == OPEN_RUN_LIMIT_CODE) throw RunLimitRefusedException(text, failure)
                        throw RunFreeRefusedException(text, failure)
                    }
                }
                throw failure
            }

        override suspend fun create(
            input: ScheduledTaskInput,
            idempotencyKey: String,
        ): String = write { api.create(idempotencyKey, input.toDto()).taskId }

        override suspend fun update(
            taskId: String,
            input: ScheduledTaskInput,
        ) = write { api.update(taskId, input.toDto()) }

        override suspend fun updateSchedule(
            taskId: String,
            schedule: Schedule,
        ) = write { api.updateSchedule(taskId, ScheduleChangeDto(schedule.toDto())) }

        override suspend fun delete(taskId: String) = write { api.delete(taskId) }

        /** Uma gravação: a que dá certo avisa que as tarefas mudaram. */
        private suspend fun <T> write(call: suspend () -> T): T =
            try {
                call().also { changes.notifyChanged() }
            } catch (failure: HttpException) {
                throw refusal(failure)
            }
    }
