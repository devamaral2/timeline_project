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
import app.braid.mobile.domain.artifact.FoodData
import app.braid.mobile.domain.artifact.FoodGeneration
import app.braid.mobile.domain.artifact.FoodItem
import app.braid.mobile.domain.artifact.FoodRecipe
import app.braid.mobile.domain.artifact.FoodTotals
import app.braid.mobile.domain.artifact.RecipeIngredient
import app.braid.mobile.domain.artifact.SleepData
import app.braid.mobile.domain.artifact.SleepPreviousNight
import app.braid.mobile.domain.artifact.TextData
import app.braid.mobile.domain.artifact.TrainingData
import app.braid.mobile.domain.artifact.UnknownData
import app.braid.mobile.domain.artifact.WorkoutCatalogData
import app.braid.mobile.domain.artifact.WorkoutCategory
import app.braid.mobile.domain.artifact.WorkoutRange
import app.braid.mobile.domain.artifact.WorkoutSessionData
import app.braid.mobile.domain.artifact.WorkoutSet
import app.braid.mobile.domain.artifact.WorkoutSnapshot
import app.braid.mobile.domain.artifact.WorkoutSplit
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
    /** Só a leitura de um artefato de Sono: ausente, nulo ou a noite anterior. */
    val previousNight: SleepPreviousNightDto? = null,
    /** Quando foi guardado em Salvos; ausente se não está lá. */
    val bookmarkedAt: String? = null,
)

/** `SleepPreviousNight` do contrato: a data (`AAAA-MM-DD`) e os dados da noite anterior. */
@Serializable
data class SleepPreviousNightDto(
    val date: String,
    val data: SleepDataDto,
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

@Serializable
data class SleepDataDto(
    val trackedSleepTime: Double,
    val score: Double,
    val date: String? = null,
    val bedtime: String? = null,
    val wakeTime: String? = null,
    val deepMinutes: Double? = null,
    val lightMinutes: Double? = null,
    val remMinutes: Double? = null,
    val awakeMinutes: Double? = null,
    val restingHeartRateBpm: Double? = null,
    val awakenings: Int? = null,
)

@Serializable
data class WorkoutRangeDto(
    val average: Double,
    val min: Double,
    val max: Double,
)

@Serializable
data class WorkoutSplitDto(
    val distanceMeters: Double,
    val durationSeconds: Double,
    val heartRateBpm: Double? = null,
    val calories: Double? = null,
    val cadenceSpm: Double? = null,
)

/** O treino do relógio dos três tipos: `walkingRunningDataSchema`, o mais completo; os outros usam menos campos. */
@Serializable
data class WorkoutSessionDataDto(
    val startedAt: String,
    val finishedAt: String? = null,
    val durationSeconds: Double,
    val calories: Double? = null,
    val avgHeartRateBpm: Double? = null,
    val maxHeartRateBpm: Double? = null,
    val minHeartRateBpm: Double? = null,
    val hrZoneSeconds: List<Double>? = null,
    val aerobicTrainingEffect: Double? = null,
    val anaerobicTrainingEffect: Double? = null,
    val trainingLoad: Double? = null,
    val distanceMeters: Double? = null,
    val avgSpeedKmh: Double? = null,
    val maxSpeedKmh: Double? = null,
    val cadenceSpm: Double? = null,
    val maxCadenceSpm: Double? = null,
    val steps: Double? = null,
    val strideLengthMeters: Double? = null,
    val groundContactMs: WorkoutRangeDto? = null,
    val verticalOscillationCm: WorkoutRangeDto? = null,
    val verticalRatioPercent: WorkoutRangeDto? = null,
    val splits: List<WorkoutSplitDto>? = null,
    /** Pares `[latitude, longitude]`. */
    val route: List<List<Double>>? = null,
)

@Serializable
data class WorkoutCatalogDataDto(
    val code: String,
    val category: String,
    val active: Boolean,
)

@Serializable
data class WorkoutSetDto(
    val id: String,
    val exercise: String,
    val repetitions: Int,
    val weight: Double,
)

/** O treino de qualquer `workoutCode`: ritmo e distância só vêm na corrida, na caminhada e na esteira; séries, na musculação. */
@Serializable
data class WorkoutSnapshotDto(
    val id: String,
    val workoutCode: String,
    val workoutName: String,
    val calories: Double,
    val duration: Double,
    val pace: Double? = null,
    val distance: Double? = null,
    val sets: List<WorkoutSetDto>? = null,
)

@Serializable
data class TrainingDataDto(
    val workouts: List<WorkoutSnapshotDto>,
    val caloriesBurned: Double,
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
data class RecipeIngredientDto(
    val name: String,
    val quantity: String,
)

@Serializable
data class FoodRecipeDto(
    val source: String,
    val servings: Double? = null,
    val prepTimeMinutes: Double? = null,
    val ingredients: List<RecipeIngredientDto>,
    val steps: List<String>,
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
    val recipe: FoodRecipeDto? = null,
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
        previousNight = previousNight?.let { SleepPreviousNight(it.date, it.data.toDomain()) },
        bookmarkedAt = bookmarkedAt?.let(::parseInstant),
    )
}

private fun SleepDataDto.toDomain() =
    SleepData(
        trackedSleepTime = trackedSleepTime,
        score = score,
        date = date,
        bedtime = bedtime,
        wakeTime = wakeTime,
        deepMinutes = deepMinutes,
        lightMinutes = lightMinutes,
        remMinutes = remMinutes,
        awakeMinutes = awakeMinutes,
        restingHeartRateBpm = restingHeartRateBpm,
        awakenings = awakenings,
    )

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
        ArtifactType.Unknown -> unknownData(data)
    }

/** O dado de um tipo que o app não conhece: um `body` em texto vira [TextData]; qualquer outra forma, [UnknownData]. */
private fun unknownData(data: JsonElement): ArtifactData {
    val body = (data as? JsonObject)?.get("body") as? JsonPrimitive
    return if (body != null && body.isString) TextData(body.content) else UnknownData
}

private fun WorkoutSessionDataDto.toDomain() =
    WorkoutSessionData(
        startedAt = parseInstant(startedAt),
        finishedAt = finishedAt?.let(::parseInstant),
        durationSeconds = durationSeconds,
        calories = calories,
        avgHeartRateBpm = avgHeartRateBpm,
        maxHeartRateBpm = maxHeartRateBpm,
        minHeartRateBpm = minHeartRateBpm,
        hrZoneSeconds = hrZoneSeconds,
        aerobicTrainingEffect = aerobicTrainingEffect,
        anaerobicTrainingEffect = anaerobicTrainingEffect,
        trainingLoad = trainingLoad,
        distanceMeters = distanceMeters,
        avgSpeedKmh = avgSpeedKmh,
        maxSpeedKmh = maxSpeedKmh,
        cadenceSpm = cadenceSpm,
        maxCadenceSpm = maxCadenceSpm,
        steps = steps,
        strideLengthMeters = strideLengthMeters,
        groundContactMs = groundContactMs?.toDomain(),
        verticalOscillationCm = verticalOscillationCm?.toDomain(),
        verticalRatioPercent = verticalRatioPercent?.toDomain(),
        splits =
            splits?.map {
                WorkoutSplit(it.distanceMeters, it.durationSeconds, it.heartRateBpm, it.calories, it.cadenceSpm)
            },
        route = route?.map { (latitude, longitude) -> latitude to longitude },
    )

private fun WorkoutRangeDto.toDomain() = WorkoutRange(average, min, max)

private fun TrainingDataDto.toDomain() = TrainingData(workouts = workouts.map { it.toDomain() }, caloriesBurned = caloriesBurned)

private fun WorkoutSnapshotDto.toDomain(): WorkoutSnapshot =
    when (workoutCode) {
        "weightlifting" ->
            WorkoutSnapshot.Weightlifting(
                id,
                workoutName,
                calories,
                duration,
                sets.orEmpty().map {
                    WorkoutSet(it.id, it.exercise, it.repetitions, it.weight)
                },
            )
        "walking", "treadmill", "running" -> WorkoutSnapshot.Cardio(id, workoutName, calories, duration, pace ?: 0.0, distance ?: 0.0)
        else -> WorkoutSnapshot.Free(id, workoutName, calories, duration)
    }

private fun FoodDataDto.toDomain() =
    FoodData(
        description = description,
        items = items.map { FoodItem(it.id, it.name, it.portion, it.approximateWeightGrams, it.caloriesKcal) },
        totals = FoodTotals(totals.totalCaloriesKcal, totals.totalProteinGrams, totals.totalCarbohydrateGrams, totals.totalFatGrams),
        recipe =
            recipe?.let { dto ->
                FoodRecipe(
                    suggested = dto.source == "model",
                    servings = dto.servings,
                    prepTimeMinutes = dto.prepTimeMinutes,
                    ingredients = dto.ingredients.map { RecipeIngredient(it.name, it.quantity) },
                    steps = dto.steps,
                )
            },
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
