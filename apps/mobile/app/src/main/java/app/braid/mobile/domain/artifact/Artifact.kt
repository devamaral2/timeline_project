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
    /** A tela pronta (ADR 0074): na leitura de um artefato e nos da tarefa aberta; nula nas listas e nos tipos de texto. */
    val view: ArtifactView? = null,
    /** Só num registro de um tipo da pessoa: o nome, o desenho e a cor dele, também nas listas. */
    val customType: CustomArtifactType? = null,
    /** Quando a pessoa o guardou em Salvos; nulo se não está lá. Guardar não é editar: a revisão e [updatedAt] não mudam. */
    val bookmarkedAt: Instant? = null,
)

/** O tipo da pessoa (ADR 0074): [icon] é um dos nomes de `CustomArtifactIcon` e [hue], o matiz em oklch. */
data class CustomArtifactType(
    val id: String,
    val name: String,
    val icon: String,
    val hue: Double,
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

/** O dado sem forma própria no app: o de um tipo desconhecido sem `body` em texto e o de um registro de um tipo da pessoa. */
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

/** O sono de uma noite, no que a lista mostra: os minutos, a pontuação e o sono profundo. */
data class SleepData(
    /** Minutos. */
    val trackedSleepTime: Double,
    val score: Double,
    val deepMinutes: Double? = null,
) : ArtifactData

/** O treino que o relógio registrou, nos três tipos de [WORKOUT_SESSION_ARTIFACT_TYPES], no que a lista mostra. */
data class WorkoutSessionData(
    val durationSeconds: Double,
    val distanceMeters: Double? = null,
    val avgHeartRateBpm: Double? = null,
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

/** Um treino de um artefato de treino, no que a lista mostra. */
data class WorkoutSnapshot(
    val name: String,
    /** Minutos. */
    val duration: Double,
)

data class TrainingData(
    val workouts: List<WorkoutSnapshot>,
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

/** Onde está o cálculo dos nutrientes que o agente faz; ausente (`null`) num alimento que já nasceu pronto. */
enum class FoodGeneration { Pending, Completed, Failed }

data class FoodData(
    val description: String,
    val items: List<FoodItem>,
    val totals: FoodTotals,
    val generation: FoodGeneration?,
    /** A estimativa nutricional é do modelo. */
    val modelEstimate: Boolean,
    /** A quantidade que a pessoa deu ao alimento copiado para a tarefa (ticket 16); ausente no que não é cópia. */
    val quantity: String? = null,
) : ArtifactData
