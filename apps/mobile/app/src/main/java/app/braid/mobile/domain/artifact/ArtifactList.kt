package app.braid.mobile.domain.artifact

import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.visibleRowTags
import java.time.Instant
import kotlin.math.floor

/*
 * A lista de Artefatos: uma seção por tipo e o que a linha de cada artefato mostra. Porte de
 * `lib/artifacts/artifact-type-groups.ts` e de `artifactRowFacts` (`lib/artifacts/artifact-drawers.ts`), conferido
 * contra a fixture `documents-groups`.
 */

/** Uma seção da lista: os artefatos de um tipo. [typeCode] é o código da API, então cada tipo desconhecido tem a sua. */
data class ArtifactTypeGroup(
    val typeCode: String,
    /** O nome do tipo no singular ("Nota"); o tipo desconhecido é "Artefato". */
    val title: String,
    /** Na ordem recebida: a da API, do mais recente para o mais antigo. */
    val artifacts: List<Artifact>,
)

/**
 * As seções, uma por tipo presente, na ordem dos tipos do contrato; os tipos que o app não conhece vão para o fim, na
 * ordem em que apareceram.
 */
fun artifactTypeGroupsOf(artifacts: List<Artifact>): List<ArtifactTypeGroup> {
    val byType = LinkedHashMap<String, MutableList<Artifact>>()
    for (artifact in artifacts) byType.getOrPut(artifact.typeCode) { mutableListOf() } += artifact

    fun rank(code: String): Int =
        ArtifactType.known
            .indexOfFirst { it.code == code }
            .let { if (it == -1) ArtifactType.known.size else it }
    return byType.entries
        .sortedBy { rank(it.key) }
        .map { (code, list) -> ArtifactTypeGroup(code, artifactTypeName(code), list) }
}

/** [Mono] é número ou código, [Fill] ocupa o que sobra e corta, [Alert] é um aviso. */
enum class ArtifactRowPartStyle(
    val code: String,
) {
    Mono("mono"),
    Fill("fill"),
    Alert("alert"),
}

/** Um trecho da linha de apoio. */
data class ArtifactRowPart(
    val text: String,
    val style: ArtifactRowPartStyle? = null,
)

data class ArtifactRowFacts(
    val support: List<ArtifactRowPart>,
    val tags: List<String>,
    /** O número do tipo na ponta direita: calorias da refeição, duração do treino. */
    val figure: String? = null,
    /** No lugar do número, enquanto o agente calcula a refeição ou quando o cálculo falhou. */
    val agentStatus: TaskStatus? = null,
)

const val MISSING_AGENT_FILE_LINE = "O arquivo não está mais na pasta."

/** "Hoje, 09:00", "Ontem, 21:12" ou "11 set., 09:00": o rótulo das telas de nota, com a inicial maiúscula. */
private fun updatedLabel(
    artifact: Artifact,
    now: Instant,
): String = whenLabel(artifact.updatedAt, now).replaceFirstChar { it.uppercaseChar() }

/** `Math.round` do JavaScript: a metade sobe. */
private fun roundHalfUp(value: Double): Double = floor(value + 0.5)

/** A linha de apoio, as tags e a ponta direita de um artefato na lista. */
fun artifactRowFacts(
    artifact: Artifact,
    now: Instant,
): ArtifactRowFacts {
    val updated = ArtifactRowPart(updatedLabel(artifact, now))
    val plain = ArtifactRowFacts(support = listOf(updated), tags = artifact.tags)
    return when (val data = artifact.data) {
        is FoodData -> foodFacts(plain, data)
        is SleepData -> {
            // O título do sono já é longo: a linha leva a duração (na ponta direita) e, na segunda linha, a pontuação e o
            // sono profundo ("Pontuação 41 · 48 min profundo"), este só quando informado e maior que zero.
            val slept =
                listOfNotNull(
                    data.trackedSleepTime
                        .takeIf { it > 0 }
                        ?.let { ArtifactRowPart(formatMinutes(it), ArtifactRowPartStyle.Mono) },
                )
            val deep = listOfNotNull(data.deepMinutes?.takeIf { it > 0 }?.let { ArtifactRowPart("${formatMinutes(it)} profundo") })
            plain.copy(support = slept + ArtifactRowPart("Pontuação ${formatDecimal(data.score)}") + deep)
        }
        is TrainingData -> {
            val names =
                data.workouts
                    .map { it.name }
                    .distinct()
                    .joinToString(", ")
            val minutes = data.workouts.sumOf { it.duration }
            plain.copy(
                support = if (names.isEmpty()) listOf(updated) else listOf(updated, ArtifactRowPart(names, ArtifactRowPartStyle.Fill)),
                figure = minutes.takeIf { it > 0 }?.let { formatMinutes(it) },
            )
        }
        is WorkoutSessionData -> workoutSessionFacts(plain, artifact.type, data)
        is WorkoutCatalogData ->
            plain.copy(support = listOf(ArtifactRowPart(data.category.code, ArtifactRowPartStyle.Mono)), tags = emptyList())
        is AgentFileData -> agentFileFacts(plain, data, updated)
        is TextData, UnknownData -> plain
    }
}

/** Com distância, a linha leva os km e, na segunda linha, o ritmo; sem ela, a duração e a frequência média. */
private fun workoutSessionFacts(
    plain: ArtifactRowFacts,
    type: ArtifactType,
    data: WorkoutSessionData,
): ArtifactRowFacts {
    val distance = data.distanceMeters?.takeIf { type != ArtifactType.FreeTraining && it > 0 }
    if (distance != null) {
        val pace = workoutPaceSeconds(distance, data.durationSeconds)
        val support = listOf(ArtifactRowPart("${workoutKilometres(distance)} km", ArtifactRowPartStyle.Mono))
        val paced = listOfNotNull(pace?.let { ArtifactRowPart("${workoutClock(it.toDouble())} /km") })
        return plain.copy(support = support + paced)
    }
    val minutes = roundHalfUp(data.durationSeconds / SECONDS_PER_MINUTE)
    val support = listOf(ArtifactRowPart(formatMinutes(minutes), ArtifactRowPartStyle.Mono))
    val heart = listOfNotNull(data.avgHeartRateBpm?.let { ArtifactRowPart("FC média ${formatDecimal(roundHalfUp(it))}") })
    return plain.copy(support = support + heart)
}

private const val SECONDS_PER_MINUTE = 60.0

private fun foodFacts(
    plain: ArtifactRowFacts,
    data: FoodData,
): ArtifactRowFacts =
    when (data.generation) {
        FoodGeneration.Pending -> plain.copy(agentStatus = TaskStatus.Running)
        FoodGeneration.Failed -> plain.copy(agentStatus = TaskStatus.Failed)
        else -> plain.copy(figure = roundHalfUp(data.totals.calories).takeIf { it > 0 }?.let { "${formatDecimal(it)} kcal" })
    }

private fun agentFileFacts(
    plain: ArtifactRowFacts,
    data: AgentFileData,
    updated: ArtifactRowPart,
): ArtifactRowFacts {
    if (data.missing) {
        return plain.copy(support = listOf(ArtifactRowPart(MISSING_AGENT_FILE_LINE, ArtifactRowPartStyle.Alert)), tags = emptyList())
    }
    val description = data.description?.trim().orEmpty()
    val line = if (description.isEmpty()) updated else ArtifactRowPart(description, ArtifactRowPartStyle.Fill)
    return plain.copy(support = listOf(line), tags = emptyList())
}

/** O que a linha da lista desenha a partir de [ArtifactRowFacts], sem Compose: a regra de `ArtifactRow` do web. */
data class ArtifactRowLayout(
    /** A ponta direita: o número do tipo ou, sem ele, o primeiro trecho do apoio (o quando, na maioria). */
    val rightMeta: String?,
    /** [rightMeta] é o número do tipo, que sai na cor do texto. */
    val figure: Boolean,
    /** O resto do apoio, na segunda linha, com " · " entre os trechos; vazio quando não sobra nada. */
    val secondLine: String,
    /** As três primeiras tags; o resto conta em [hiddenTags]. */
    val tags: List<String>,
    val hiddenTags: Int,
    val agentStatus: TaskStatus?,
)

fun artifactRowLayout(facts: ArtifactRowFacts): ArtifactRowLayout {
    val (visible, hidden) = visibleRowTags(facts.tags, ROW_TAG_LIMIT)
    val figure = facts.figure
    return ArtifactRowLayout(
        rightMeta = figure ?: facts.support.firstOrNull()?.text,
        figure = figure != null,
        secondLine = (if (figure != null) facts.support else facts.support.drop(1)).joinToString(" · ") { it.text },
        tags = visible,
        hiddenTags = hidden,
        agentStatus = facts.agentStatus,
    )
}

private const val ROW_TAG_LIMIT = 3
