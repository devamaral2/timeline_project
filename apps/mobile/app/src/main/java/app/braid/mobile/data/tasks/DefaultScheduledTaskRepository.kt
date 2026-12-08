package app.braid.mobile.data.tasks

import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.domain.task.RunAlreadyOpenException
import app.braid.mobile.domain.task.ScheduleNotFoundException
import app.braid.mobile.domain.task.ScheduledRun
import app.braid.mobile.domain.task.ScheduledTask
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskStatus
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import java.time.OffsetDateTime
import javax.inject.Inject

/** `scheduledTaskSchema`: do cartão, o detalhe só lê o status; o resto já vem da tarefa. */
@Serializable
data class ScheduledTaskDto(
    val status: String? = null,
    val schedule: ScheduleDto,
    val runs: List<ScheduledRunDto> = emptyList(),
    val nextRunAt: String? = null,
)

@Serializable
data class ScheduledRunDto(
    val id: String,
    val status: String,
    val startedAt: String? = null,
    val finishedAt: String? = null,
)

@Serializable
data class RunStartedDto(
    val runId: String,
)

fun ScheduledTaskDto.toDomain() =
    ScheduledTask(
        status = status?.let(TaskStatus::fromCode),
        schedule = schedule.toDomain(),
        runs =
            runs.map { run ->
                ScheduledRun(
                    id = run.id,
                    status = TaskStatus.fromCode(run.status),
                    startedAt = run.startedAt?.let { OffsetDateTime.parse(it).toInstant() },
                    finishedAt = run.finishedAt?.let { OffsetDateTime.parse(it).toInstant() },
                )
            },
        nextRunAt = nextRunAt?.let { OffsetDateTime.parse(it).toInstant() },
    )

class DefaultScheduledTaskRepository
    @Inject
    constructor(
        private val api: ScheduledTasksApi,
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
    }
