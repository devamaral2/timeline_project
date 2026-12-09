package app.braid.mobile.data.tasks

import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.data.requests.ModelSelectionDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.task.FinishedAtChange
import app.braid.mobile.domain.task.RecurrenceFrequency
import app.braid.mobile.domain.task.RecurrenceRule
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduleFrequency
import app.braid.mobile.domain.task.ScheduleMode
import app.braid.mobile.domain.task.StatusPatch
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskPriority
import app.braid.mobile.domain.task.TaskRecurrence
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.timeline.toIsoMillis
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.OffsetDateTime

/** `taskCardSchema` do `packages/contracts`, campo a campo. */
@Serializable
data class TaskCardDto(
    val id: String,
    val actor: String,
    val kind: String,
    val status: String? = null,
    val priority: String,
    val name: String,
    val description: String,
    val project: ProjectDto,
    val situation: String? = null,
    val location: String? = null,
    val startedAt: String? = null,
    val estimatedFinishAt: String? = null,
    val finishedAt: String? = null,
    val longRunning: Boolean,
    val notifyOffsetsMinutes: List<Double> = emptyList(),
    val tags: List<String> = emptyList(),
    val artifactTypes: List<String> = emptyList(),
    val parentTaskId: String? = null,
    val recurrence: TaskRecurrenceDto? = null,
    val revision: Int,
    val createdAt: String,
    val updatedAt: String,
    val model: ModelSelectionDto? = null,
    /** `hermes: true` do contrato: só a conversa com o Hermes (tarefa `chat`) o traz. */
    val hermes: Boolean = false,
    /** O perfil de agente que atende a tarefa (spec #321); texto, não enum: um perfil novo não pode derrubar a lista. */
    val agent: String? = null,
    /** `local: true` do contrato: só a conversa com o Claude Code da máquina de origem (tarefa `chat`, ADR 0032) o traz. */
    val local: Boolean = false,
    /** Só na tarefa agendada (`cron`, ADR 0036). */
    val schedule: ScheduleDto? = null,
    /** Só na tarefa agendada que escolheu um perfil de agente (ADR 0038). */
    val agent: String? = null,
)

/** `scheduleSchema`, na leitura e no corpo da criação e da edição. */
@Serializable
data class ScheduleDto(
    val mode: String,
    val date: String,
    val time: String,
    val frequency: String,
    val interval: Int,
    val weekdays: Int,
    val monthDay: Int,
    val expression: String,
    val timeZone: String,
)

/** Um modo ou uma frequência que este app não entende não derruba a leitura: a tarefa fica sem a regra. */
fun ScheduleDto.toDomain(): Schedule? {
    val knownMode = ScheduleMode.entries.firstOrNull { it.code == mode } ?: return null
    val knownFrequency = ScheduleFrequency.entries.firstOrNull { it.code == frequency } ?: return null
    return Schedule(knownMode, date, time, knownFrequency, interval, weekdays, monthDay, expression, timeZone)
}

@Serializable
data class TaskRecurrenceDto(
    val id: String,
    val occurrenceOn: String,
    val detached: Boolean,
    val rule: RecurrenceRuleDto,
)

@Serializable
data class RecurrenceRuleDto(
    val frequency: String,
    val interval: Int,
    val byWeekday: Int? = null,
    val byMonthDay: Int? = null,
    val byMonth: Int? = null,
    val timeOfDay: String,
    val startsOn: String,
    val endsOn: String? = null,
)

/** `setTaskSituationInputSchema`: só a situação nova. */
@Serializable
data class SetSituationBody(
    val situation: String,
)

/** `agendaPageSchema`: a página e o cursor da próxima, que some na última. */
@Serializable
data class AgendaPageDto(
    val items: List<TaskCardDto>,
    @SerialName("nextCursor") val nextCursor: String? = null,
)

fun TaskCardDto.toDomain(): TaskCard =
    TaskCard(
        id = id,
        actor = if (actor == "agent") TaskActor.Agent else TaskActor.Human,
        kind = TaskKind.fromCode(kind),
        status = status?.let(TaskStatus::fromCode),
        name = name,
        startedAt = startedAt?.let(::parseInstant),
        estimatedFinishAt = estimatedFinishAt?.let(::parseInstant),
        longRunning = longRunning,
        tags = tags,
        revision = revision,
        artifactTypes = artifactTypes,
        priority = TaskPriority.fromCode(priority),
        recurrence = recurrence?.toDomain(),
        parentTaskId = parentTaskId,
        notifyOffsetsMinutes = notifyOffsetsMinutes.map { it.toInt() },
        project = project.toDomain(),
        situation = TaskSituation.fromCode(situation),
        model = model?.toDomain(),
        hermes = hermes,
        agent = agent,
        local = local,
        schedule = schedule?.toDomain(),
        agent = agent,
    )

fun TaskRecurrenceDto.toDomain() =
    TaskRecurrence(
        id = id,
        occurrenceOn = occurrenceOn,
        detached = detached,
        rule =
            RecurrenceRule(
                frequency = RecurrenceFrequency.fromCode(rule.frequency),
                interval = rule.interval,
                byWeekday = rule.byWeekday,
                byMonthDay = rule.byMonthDay,
                byMonth = rule.byMonth,
                timeOfDay = rule.timeOfDay,
                startsOn = rule.startsOn,
                endsOn = rule.endsOn,
            ),
    )

private fun parseInstant(value: String) = OffsetDateTime.parse(value).toInstant()

/** O corpo do `PATCH`: `finishedAt` ausente não muda a conclusão e `null` a apaga, então não dá para ser um DTO com padrão. */
fun StatusPatch.toBody(): JsonObject =
    buildJsonObject {
        put("expectedRevision", expectedRevision)
        put("status", status.code)
        when (val change = finishedAt) {
            FinishedAtChange.Unchanged -> Unit
            FinishedAtChange.Cleared -> put("finishedAt", JsonNull)
            is FinishedAtChange.Set -> put("finishedAt", JsonPrimitive(toIsoMillis(change.at)))
        }
    }
