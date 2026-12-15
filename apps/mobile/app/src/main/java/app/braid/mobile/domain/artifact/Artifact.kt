package app.braid.mobile.domain.artifact

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskKind
import java.time.Instant

/**
 * Um artefato (o artefato do contrato). [data] tem a forma que o [type] diz; o texto e o roteador
 * guardam um [TextData], o alimento um [FoodData], e assim por diante.
 */
data class Artifact(
    val id: String,
    val name: String,
    val type: ArtifactType,
    val data: ArtifactData,
    /** Artefato global: sem dono, todos leem e ninguém edita pelo app. */
    val global: Boolean,
    val tags: List<String>,
    val revision: Int,
    val createdAt: Instant,
    val updatedAt: Instant,
    /** As tarefas em que o artefato aparece; vazio no que uma lista devolve sem elas. */
    val tasks: List<ArtifactTaskLink> = emptyList(),
    /** O código do tipo como a API o mandou: o do [type] ou, num tipo desconhecido, o que o app não conhece. */
    val typeCode: String = type.code,
    /** A IA que escreveu o artefato; ausente no que uma pessoa fez e quando a API não sabe quem foi. */
    val model: ArtifactModel? = null,
    /** O projeto do artefato com dono; ausente no global. */
    val project: Project? = null,
    /** A noite anterior, só na leitura de um artefato de Sono (as listas e a tarefa não a trazem); nula sem noite próxima. */
    val previousNight: SleepPreviousNight? = null,
    /** Quando a pessoa o guardou em Salvos; nulo se não está lá. Guardar não é editar: a revisão e [updatedAt] não mudam. */
    val bookmarkedAt: Instant? = null,
)

/** O provedor e o id do modelo no provedor. */
data class ArtifactModel(
    val provider: ModelProvider,
    val model: String,
)

/** Uma tarefa em que o artefato aparece. [relation] é o código do contrato (`creates`, `updates`, `uses`, `deletes`), que a tela mostra como está. */
data class ArtifactTaskLink(
    val taskId: String,
    val relation: String,
    val name: String,
    val actor: TaskActor,
    val kind: TaskKind,
    val startedAt: Instant?,
    val estimatedFinishAt: Instant?,
)

sealed interface ArtifactData

/** O dado de um tipo desconhecido que não traz um `body` em texto: só o nome do artefato aparece. */
data object UnknownData : ArtifactData

data class TextData(
    val body: String,
) : ArtifactData

/** O arquivo de skill ou agente do Hermes que o artefato aponta (o ticket 18 o lê). */
data class AgentFileData(
    val path: String,
    val hash: String,
    val missing: Boolean,
    val description: String?,
) : ArtifactData

/**
 * O sono de uma noite. [trackedSleepTime] e [score] são sempre lidos; o resto (a noite enriquecida, #192) é opcional e
 * nulo nos registros antigos. Um zero é um valor informado, não ausência.
 */
data class SleepData(
    /** Minutos. */
    val trackedSleepTime: Double,
    val score: Double,
    /** O dia em que a pessoa acordou (`AAAA-MM-DD`); ausente na noite antiga, que não tem título nem comparativo. */
    val date: String? = null,
    /** O horário em que deitou ("01:44"). */
    val bedtime: String? = null,
    /** O horário em que acordou ("05:01"). */
    val wakeTime: String? = null,
    val deepMinutes: Double? = null,
    val lightMinutes: Double? = null,
    val remMinutes: Double? = null,
    val awakeMinutes: Double? = null,
    val restingHeartRateBpm: Double? = null,
    val awakenings: Int? = null,
) : ArtifactData

/** A noite anterior que a leitura do artefato de Sono traz: a [date] (`AAAA-MM-DD`) e os dados dela. */
data class SleepPreviousNight(
    val date: String,
    val data: SleepData,
)

/** Uma medida com a média e os extremos da sessão. */
data class WorkoutRange(
    val average: Double,
    val min: Double,
    val max: Double,
)

/** Um trecho da sessão (a volta do relógio): em geral 1 km, e o último com o que sobrou. */
data class WorkoutSplit(
    val distanceMeters: Double,
    val durationSeconds: Double,
    val heartRateBpm: Double? = null,
    val calories: Double? = null,
    /** Passos por minuto. */
    val cadenceSpm: Double? = null,
)

/**
 * O treino que o relógio registrou (`workout-session-data.ts` do contrato), um por sessão, nos três tipos de
 * [WORKOUT_SESSION_ARTIFACT_TYPES]. Um campo nulo não foi informado; o treino livre não usa os de deslocamento.
 */
data class WorkoutSessionData(
    val startedAt: Instant,
    /** Ausente, o fim é o início mais a duração. */
    val finishedAt: Instant? = null,
    val durationSeconds: Double,
    val calories: Double? = null,
    val avgHeartRateBpm: Double? = null,
    val maxHeartRateBpm: Double? = null,
    val minHeartRateBpm: Double? = null,
    /** Segundos por faixa de frequência cardíaca: abaixo da zona 1 e, depois, de Z1 a Z5. */
    val hrZoneSeconds: List<Double>? = null,
    /** Efeito do treino, de 0 a 5. */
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
    val groundContactMs: WorkoutRange? = null,
    val verticalOscillationCm: WorkoutRange? = null,
    val verticalRatioPercent: WorkoutRange? = null,
    val splits: List<WorkoutSplit>? = null,
    /** O trajeto do GPS como pares latitude e longitude. */
    val route: List<Pair<Double, Double>>? = null,
) : ArtifactData

data class WorkoutCatalogData(
    val code: String,
    val category: WorkoutCategory,
    val active: Boolean,
) : ArtifactData

enum class WorkoutCategory(
    val code: String,
    val label: String,
) {
    Cardio("cardio", "Cardio"),
    Strength("strength", "Força"),
    Free("free", "Livre"),
    ;

    companion object {
        fun fromCode(code: String): WorkoutCategory =
            entries.firstOrNull { it.code == code } ?: error("Categoria de exercício desconhecida: $code")
    }
}

data class WorkoutSet(
    val id: String,
    val exercise: String,
    val repetitions: Int,
    val weight: Double,
)

/** O treino que um artefato de treino guarda: corrida e caminhada têm ritmo e distância, musculação tem séries. */
sealed interface WorkoutSnapshot {
    val id: String
    val name: String
    val calories: Double

    /** Minutos. */
    val duration: Double

    data class Cardio(
        override val id: String,
        override val name: String,
        override val calories: Double,
        override val duration: Double,
        /** Minutos decimais por quilômetro. */
        val pace: Double,
        val distance: Double,
    ) : WorkoutSnapshot

    data class Weightlifting(
        override val id: String,
        override val name: String,
        override val calories: Double,
        override val duration: Double,
        val sets: List<WorkoutSet>,
    ) : WorkoutSnapshot

    data class Free(
        override val id: String,
        override val name: String,
        override val calories: Double,
        override val duration: Double,
    ) : WorkoutSnapshot
}

data class TrainingData(
    val workouts: List<WorkoutSnapshot>,
    val caloriesBurned: Double,
) : ArtifactData

data class FoodTotals(
    val calories: Double,
    val proteinGrams: Double,
    val carbohydrateGrams: Double,
    val fatGrams: Double,
)

data class FoodItem(
    val id: String,
    val name: String,
    val portion: String,
    val weightGrams: Double,
    val calories: Double,
)

data class RecipeIngredient(
    val name: String,
    val quantity: String,
)

data class FoodRecipe(
    /** O modelo propôs o preparo: a tela diz "Sugerida". */
    val suggested: Boolean,
    val servings: Double?,
    val prepTimeMinutes: Double?,
    val ingredients: List<RecipeIngredient>,
    val steps: List<String>,
)

/** Onde está o cálculo dos nutrientes que o agente faz; ausente (`null`) num alimento que já nasceu pronto. */
enum class FoodGeneration { Pending, Completed, Failed }

data class FoodData(
    val description: String,
    val items: List<FoodItem>,
    val totals: FoodTotals,
    val recipe: FoodRecipe?,
    val generation: FoodGeneration?,
    /** A estimativa nutricional é do modelo. */
    val modelEstimate: Boolean,
    /** A quantidade que a pessoa deu ao alimento copiado para a tarefa (ticket 16); ausente no que não é cópia. */
    val quantity: String? = null,
) : ArtifactData
