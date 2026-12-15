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

/**
 * Todas as seções da faixa de Artefatos: uma por tipo de [ArtifactType.known], na ordem do contrato, ainda que nenhum artefato seja
 * dele (a faixa mostra os tipos que existem, não só os que já têm artefato), e no fim os tipos presentes que o app não conhece.
 * Espelha `allArtifactTypeGroupsOf` do web.
 */
fun allArtifactTypeGroupsOf(artifacts: List<Artifact>): List<ArtifactTypeGroup> {
    val present = artifactTypeGroupsOf(artifacts)
    val known =
        ArtifactType.known.map { type ->
            present.firstOrNull { it.typeCode == type.code } ?: ArtifactTypeGroup(type.code, artifactTypeName(type.code), emptyList())
        }
    return known + present.filter { group -> ArtifactType.known.none { it.code == group.typeCode } }
}

/**
 * O índice da seção aberta na faixa de glifos: a do tipo [chosen] ou, se a pessoa ainda não escolheu ou o tipo saiu do que está à
 * vista (uma ficha o esvaziou), a primeira.
 */
fun openTypeIndex(
    groups: List<ArtifactTypeGroup>,
    chosen: String?,
): Int = groups.indexOfFirst { it.typeCode == chosen }.takeIf { it >= 0 } ?: 0

/** A chave do painel Salvos, que vem antes dos tipos; nenhum tipo de artefato tem este nome. */
const val SAVED_PANEL_KEY = "saved"

/** Os artefatos salvos, do salvo mais recentemente para o mais antigo (`bookmarkedAt`); o empate fica na ordem recebida. */
fun savedArtifactsOf(artifacts: List<Artifact>): List<Artifact> =
    artifacts.filter { it.bookmarkedAt != null }.sortedByDescending { it.bookmarkedAt }

/**
 * A chave do painel aberto: a escolhida se ela ainda existe (Salvos sempre existe; um tipo que uma ficha esvaziou continua na faixa,
 * com zero) ou, sem escolha ou com um tipo desconhecido que saiu da faixa, o primeiro tipo; sem nenhum tipo, Salvos.
 */
fun openPanelKey(
    groups: List<ArtifactTypeGroup>,
    chosen: String?,
): String =
    when {
        chosen == SAVED_PANEL_KEY -> SAVED_PANEL_KEY
        else -> groups.firstOrNull { it.typeCode == chosen }?.typeCode ?: groups.firstOrNull()?.typeCode ?: SAVED_PANEL_KEY
    }

/** O índice do painel aberto na faixa, em que Salvos é a coluna 0 e os tipos vêm depois dele. */
fun openPanelIndex(
    groups: List<ArtifactTypeGroup>,
    chosen: String?,
): Int =
    when (val key = openPanelKey(groups, chosen)) {
        SAVED_PANEL_KEY -> 0
        else -> groups.indexOfFirst { it.typeCode == key } + 1
    }

/** Onde a tela abre pela primeira vez: Salvos se há algo salvo, senão o primeiro tipo que tem artefato (não a primeira coluna da faixa). */
fun initialPanelOf(artifacts: List<Artifact>): String =
    if (artifacts.any { it.bookmarkedAt != null }) {
        SAVED_PANEL_KEY
    } else {
        artifactTypeGroupsOf(artifacts).firstOrNull()?.typeCode ?: SAVED_PANEL_KEY
    }

/** [Mono] é número ou código, [Fill] ocupa o que sobra e corta, [Alert] é um aviso. */
enum class ArtifactRowPartStyle(
    val code: String,
) {
    Mono("mono"),
    Fill("fill"),
    Alert("alert"),
}

/** Um trecho do apoio (a terceira linha). */
data class ArtifactRowPart(
    val text: String,
    val style: ArtifactRowPartStyle? = null,
)

data class ArtifactRowFacts(
    /** O quando da segunda linha: "Hoje, 09:00". */
    val updated: String,
    /** O apoio do tipo, sem o quando: a terceira linha. Vazio quando o tipo não tem o que dizer. */
    val support: List<ArtifactRowPart>,
    val tags: List<String>,
    /** O número do tipo no começo da terceira linha: calorias da refeição, duração do treino. */
    val figure: String? = null,
    /** Enquanto o agente calcula a refeição ou quando o cálculo falhou: o ícone antes do nome do tipo. */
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

private val LINE_BREAK = Regex("\r?\n")

/**
 * A primeira linha com texto, sem os marcadores do markdown no começo (`#`, `>`, `-`, `*`): o começo do conteúdo para a
 * terceira linha. Vazio quando não há texto.
 */
fun firstTextLine(body: String): String {
    for (raw in body.split(LINE_BREAK)) {
        val line = raw.trimStart(' ', '\t', '#', '>', '*', '-').trim()
        if (line.isNotEmpty()) return line
    }
    return ""
}

private fun fill(text: String): List<ArtifactRowPart> =
    if (text.isEmpty()) emptyList() else listOf(ArtifactRowPart(text, ArtifactRowPartStyle.Fill))

/** O quando, o apoio, as tags e a ponta do tipo de um artefato na lista. */
fun artifactRowFacts(
    artifact: Artifact,
    now: Instant,
): ArtifactRowFacts {
    val plain = ArtifactRowFacts(updated = updatedLabel(artifact, now), support = emptyList(), tags = artifact.tags)
    return when (val data = artifact.data) {
        is FoodData -> foodFacts(plain, data)
        is SleepData -> {
            // A terceira linha leva a duração, a pontuação e o sono profundo ("3 h 15 · Pontuação 41 · 48 min profundo"),
            // este só quando informado e maior que zero.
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
            plain.copy(support = fill(names), figure = minutes.takeIf { it > 0 }?.let { formatMinutes(it) })
        }
        is WorkoutSessionData -> workoutSessionFacts(plain, artifact.type, data)
        is WorkoutCatalogData ->
            plain.copy(support = listOf(ArtifactRowPart(data.category.code, ArtifactRowPartStyle.Mono)), tags = emptyList())
        is AgentFileData -> agentFileFacts(plain, data)
        // O tipo que o app não conhece não tem a primeira linha do conteúdo, como no web.
        is TextData -> if (artifact.type == ArtifactType.Unknown) plain else plain.copy(support = fill(firstTextLine(data.body)))
        UnknownData -> plain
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
): ArtifactRowFacts {
    val described = plain.copy(support = fill(firstTextLine(data.description)))
    return when (data.generation) {
        FoodGeneration.Pending -> described.copy(agentStatus = TaskStatus.Running)
        FoodGeneration.Failed -> described.copy(agentStatus = TaskStatus.Failed)
        else -> described.copy(figure = roundHalfUp(data.totals.calories).takeIf { it > 0 }?.let { "${formatDecimal(it)} kcal" })
    }
}

private fun agentFileFacts(
    plain: ArtifactRowFacts,
    data: AgentFileData,
): ArtifactRowFacts {
    if (data.missing) {
        return plain.copy(support = listOf(ArtifactRowPart(MISSING_AGENT_FILE_LINE, ArtifactRowPartStyle.Alert)), tags = emptyList())
    }
    return plain.copy(support = fill(data.description?.trim().orEmpty()), tags = emptyList())
}

/** O que a linha da lista desenha a partir de [ArtifactRowFacts], sem Compose: a regra de `ArtifactRow` do web. */
data class ArtifactRowLayout(
    val updated: String,
    /** O número do tipo, que abre a terceira linha na cor do texto. */
    val figure: String?,
    /** O apoio, com " · " entre os trechos; vazio quando não há. */
    val description: String,
    /** O apoio é um aviso (arquivo sumido): sai na cor de alerta. */
    val alert: Boolean,
    /** As três primeiras tags; o resto conta em [hiddenTags]. */
    val tags: List<String>,
    val hiddenTags: Int,
    val agentStatus: TaskStatus?,
)

fun artifactRowLayout(facts: ArtifactRowFacts): ArtifactRowLayout {
    val (visible, hidden) = visibleRowTags(facts.tags, ROW_TAG_LIMIT)
    return ArtifactRowLayout(
        updated = facts.updated,
        figure = facts.figure,
        description = facts.support.joinToString(" · ") { it.text },
        alert = facts.support.any { it.style == ArtifactRowPartStyle.Alert },
        tags = visible,
        hiddenTags = hidden,
        agentStatus = facts.agentStatus,
    )
}

private const val ROW_TAG_LIMIT = 3
