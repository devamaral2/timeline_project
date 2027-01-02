package app.braid.mobile.data.artifacts

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.artifact.AgentFileData
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.ArtifactData
import app.braid.mobile.domain.artifact.ArtifactModel
import app.braid.mobile.domain.artifact.ArtifactTaskLink
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.CustomArtifactType
import app.braid.mobile.domain.artifact.FoodData
import app.braid.mobile.domain.artifact.FoodGeneration
import app.braid.mobile.domain.artifact.FoodItem
import app.braid.mobile.domain.artifact.FoodTotals
import app.braid.mobile.domain.artifact.SleepData
import app.braid.mobile.domain.artifact.TextData
import app.braid.mobile.domain.artifact.TrainingData
import app.braid.mobile.domain.artifact.UnknownData
import app.braid.mobile.domain.artifact.WorkoutCatalogData
import app.braid.mobile.domain.artifact.WorkoutCategory
import app.braid.mobile.domain.artifact.WorkoutSessionData
import app.braid.mobile.domain.artifact.WorkoutSnapshot
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskKind
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.OffsetDateTime

/** `artifactSchema` do `packages/contracts`: o `data` só tem forma depois de olhar o `type`. */
@Serializable
data class ArtifactDto(
    val id: String,
    val name: String,
    val type: String,
    val data: JsonElement,
    val global: Boolean,
    val derived: Boolean = false,
    val tasks: List<ArtifactTaskLinkDto> = emptyList(),
    val tags: List<String> = emptyList(),
    val revision: Int,
    val createdAt: String,
    val updatedAt: String,
    val model: ArtifactModelDto? = null,
    val project: ProjectDto? = null,
    /** A tela do artefato (ADR 0074), na leitura de um e nos artefatos da tarefa aberta; lida em `ArtifactViewDtos.kt`. */
    val view: JsonElement? = null,
    /** Só num `custom`: o tipo da pessoa a que o registro pertence. */
    val customType: CustomArtifactTypeDto? = null,
    /** Quando foi guardado em Salvos; ausente se não está lá. */
    val bookmarkedAt: String? = null,
)

/** `customTypeRefSchema`. */
@Serializable
data class CustomArtifactTypeDto(
    val id: String,
    val name: String,
    val icon: String,
    val hue: Double,
)

/** A IA que escreveu o artefato. */
@Serializable
data class ArtifactModelDto(
    val provider: String,
    val model: String,
)

/** `createArtifactResponseSchema`. */
@Serializable
data class CreateArtifactResponseDto(
    val artifactId: String,
)

@Serializable
data class ArtifactTaskLinkDto(
    val taskId: String,
    val relation: String,
    val name: String,
    val actor: String,
    val kind: String,
    val startedAt: String? = null,
    val estimatedFinishAt: String? = null,
)

@Serializable
data class TextDataDto(
    val body: String,
)

@Serializable
data class AgentFileDataDto(
    val path: String,
    val hash: String,
    val missing: Boolean,
    val description: String? = null,
)

/** O que a lista de um sono usa; a noite inteira vem pronta em `view`. */
@Serializable
data class SleepDataDto(
    val trackedSleepTime: Double,
    val score: Double,
    val deepMinutes: Double? = null,
)

/** O que a lista de um treino do relógio usa; a tela vem pronta em `view`. */
@Serializable
data class WorkoutSessionDataDto(
    val durationSeconds: Double,
    val distanceMeters: Double? = null,
    val avgHeartRateBpm: Double? = null,
)

@Serializable
data class WorkoutCatalogDataDto(
    val code: String,
    val category: String,
    val active: Boolean,
)

@Serializable
data class WorkoutSnapshotDto(
    val workoutName: String,
    val duration: Double,
)

@Serializable
data class TrainingDataDto(
    val workouts: List<WorkoutSnapshotDto>,
)

@Serializable
data class FoodItemDto(
    val id: String,
    val name: String,
    val portion: String,
    val approximateWeightGrams: Double,
    val caloriesKcal: Double,
)

@Serializable
data class FoodTotalsDto(
    val totalCaloriesKcal: Double,
    val totalProteinGrams: Double,
    val totalCarbohydrateGrams: Double,
    val totalFatGrams: Double,
)

@Serializable
data class FoodGenerationDto(
    val status: String,
)

@Serializable
data class FoodDataDto(
    val description: String,
    val items: List<FoodItemDto>,
    val totals: FoodTotalsDto,
    val generation: FoodGenerationDto? = null,
    val nutritionSource: String? = null,
    val quantity: String? = null,
)

fun ArtifactDto.toDomain(): Artifact {
    val artifactType = ArtifactType.fromCode(type)
    return Artifact(
        id = id,
        name = name,
        type = artifactType,
        typeCode = type,
        data = decodeData(artifactType, data),
        global = global,
        tags = tags,
        revision = revision,
        createdAt = parseInstant(createdAt),
        updatedAt = parseInstant(updatedAt),
        tasks = tasks.map { it.toDomain() },
        // Um provedor que o app não conhece fica sem as duas linhas, como numa tarefa.
        model = model?.let { dto -> ModelProvider.fromCodeOrNull(dto.provider)?.let { ArtifactModel(it, dto.model) } },
        project = project?.toDomain(),
        view = decodeArtifactView(view),
        customType = customType?.let { CustomArtifactType(it.id, it.name, it.icon, it.hue) },
        bookmarkedAt = bookmarkedAt?.let(::parseInstant),
    )
}

private fun SleepDataDto.toDomain() = SleepData(trackedSleepTime, score, deepMinutes)

private fun ArtifactTaskLinkDto.toDomain() =
    ArtifactTaskLink(
        taskId = taskId,
        relation = relation,
        name = name,
        actor = if (actor == "agent") TaskActor.Agent else TaskActor.Human,
        kind = TaskKind.fromCode(kind),
        startedAt = startedAt?.let(::parseInstant),
        estimatedFinishAt = estimatedFinishAt?.let(::parseInstant),
    )

private fun decodeData(
    type: ArtifactType,
    data: JsonElement,
): ArtifactData =
    when (type) {
        ArtifactType.Text,
        ArtifactType.News,
        ArtifactType.EmailSummary,
        ArtifactType.WhatsAppSummary,
        ArtifactType.YoutubeTranscript,
        ArtifactType.WebPage,
        ArtifactType.Router,
        -> TextData(BraidJson.decodeFromJsonElement(TextDataDto.serializer(), data).body)
        ArtifactType.Skill, ArtifactType.Agent ->
            BraidJson
                .decodeFromJsonElement(
                    AgentFileDataDto.serializer(),
                    data,
                ).let { AgentFileData(it.path, it.hash, it.missing, it.description) }
        ArtifactType.Sleep -> BraidJson.decodeFromJsonElement(SleepDataDto.serializer(), data).toDomain()
        ArtifactType.Workout ->
            BraidJson.decodeFromJsonElement(WorkoutCatalogDataDto.serializer(), data).let {
                WorkoutCatalogData(it.code, WorkoutCategory.fromCode(it.category), it.active)
            }
        ArtifactType.Training -> BraidJson.decodeFromJsonElement(TrainingDataDto.serializer(), data).toDomain()
        ArtifactType.Food -> BraidJson.decodeFromJsonElement(FoodDataDto.serializer(), data).toDomain()
        ArtifactType.WalkingRunning, ArtifactType.Treadmill, ArtifactType.FreeTraining ->
            BraidJson.decodeFromJsonElement(WorkoutSessionDataDto.serializer(), data).toDomain()
        ArtifactType.Custom, ArtifactType.Unknown -> unknownData(data)
    }

/**
 * O dado de um tipo que o app não conhece: um `body` em texto vira [TextData]; qualquer outra forma, [UnknownData]. O
 * registro de um tipo da pessoa também fica em [UnknownData]: os valores dele só se leem pela tela.
 */
private fun unknownData(data: JsonElement): ArtifactData {
    val body = (data as? JsonObject)?.get("body") as? JsonPrimitive
    return if (body != null && body.isString) TextData(body.content) else UnknownData
}

private fun WorkoutSessionDataDto.toDomain() = WorkoutSessionData(durationSeconds, distanceMeters, avgHeartRateBpm)

private fun TrainingDataDto.toDomain() = TrainingData(workouts.map { WorkoutSnapshot(it.workoutName, it.duration) })

private fun FoodDataDto.toDomain() =
    FoodData(
        description = description,
        items = items.map { FoodItem(it.id, it.name, it.portion, it.approximateWeightGrams, it.caloriesKcal) },
        totals = FoodTotals(totals.totalCaloriesKcal, totals.totalProteinGrams, totals.totalCarbohydrateGrams, totals.totalFatGrams),
        generation =
            when (generation?.status) {
                "pending" -> FoodGeneration.Pending
                "completed" -> FoodGeneration.Completed
                "failed" -> FoodGeneration.Failed
                else -> null
            },
        modelEstimate = nutritionSource == "model-estimate",
        quantity = quantity,
    )

/** O contrato aceita qualquer número de casas de segundo; o `OffsetDateTime` só até nove. */
private val EXTRA_FRACTION = Regex("""(\.\d{9})\d+""")

private fun parseInstant(value: String): Instant = OffsetDateTime.parse(value.replace(EXTRA_FRACTION, "$1")).toInstant()
