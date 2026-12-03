package app.braid.mobile.domain.artifact

import java.time.Duration
import java.time.Instant

/** O rótulo do tipo na tela: o texto é "Nota", o alimento "Refeição". */
fun artifactTypeLabel(type: ArtifactType): String =
    when (type) {
        ArtifactType.Text -> "Nota"
        ArtifactType.News -> "Notícias"
        ArtifactType.EmailSummary -> "Resumo de e-mail"
        ArtifactType.WhatsAppSummary -> "Resumo de WhatsApp"
        ArtifactType.YoutubeTranscript -> "Transcrição"
        ArtifactType.Food -> "Refeição"
        ArtifactType.Sleep -> "Sono"
        ArtifactType.Training -> "Treino"
        ArtifactType.Workout -> "Exercício"
        ArtifactType.Skill -> "Skill"
        ArtifactType.Agent -> "Agente"
        ArtifactType.Router -> "Roteador"
        ArtifactType.Unknown -> "Artefato"
    }

/**
 * O tipo que escolhe o ícone da folha: a refeição usa o da tarefa de refeição (`meal`), o treino e o sono os das
 * tarefas de mesmo nome. O exercício tem desenho próprio, diferente do treino.
 */
fun artifactVisualType(type: ArtifactType): String =
    when (type) {
        ArtifactType.Food -> "meal"
        else -> type.code
    }

/**
 * O matiz OKLCH de cada tipo de artefato (`artifactTypeHue` do web). Tipos desconhecidos devolvem nulo para usar a
 * cápsula neutra.
 */
fun artifactTypeHue(type: ArtifactType?): Double? =
    when (type) {
        ArtifactType.Text -> 187.8
        ArtifactType.News -> 212.0
        ArtifactType.EmailSummary -> 38.0
        ArtifactType.WhatsAppSummary -> 152.0
        ArtifactType.YoutubeTranscript -> 14.0
        ArtifactType.Food -> 72.0
        ArtifactType.Sleep -> 287.8
        ArtifactType.Training -> 134.8
        ArtifactType.Workout -> 232.5
        ArtifactType.Skill -> 212.0
        ArtifactType.Agent -> 187.8
        ArtifactType.Router -> 252.0
        ArtifactType.Unknown, null -> null
    }

/** "3 artefatos": a legenda no topo da lista. */
fun artifactCountLabel(count: Int): String =
    when (count) {
        0 -> "Nenhum artefato"
        1 -> "1 artefato"
        else -> "$count artefatos"
    }

private val HEADING_MARKER = Regex("^\\s*#{1,6}\\s+")

/**
 * O corpo em markdown de um artefato com corpo em markdown (texto livre, roteador ou um tipo desconhecido que traz `body`), sem o título repetido na primeira linha
 * (a tela já o mostra). Os outros tipos não têm markdown: vazio.
 */
fun markdownBodyOf(artifact: Artifact): String {
    val body = (artifact.data as? TextData)?.body ?: return ""
    if (!artifact.type.showsBody) return ""
    val lines = body.split(Regex("\r?\n")).toMutableList()
    val firstIndex = lines.indexOfFirst { it.isNotBlank() }
    if (firstIndex >= 0 && lines[firstIndex].trim().replace(HEADING_MARKER, "") == artifact.name) {
        repeat(firstIndex + 1) { lines.removeAt(0) }
    }
    return lines.joinToString("\n").trim()
}

/** A noite de uma nota de sono: o título é o dia (ou os dois dias) da tarefa e, com fim planejado, quanto ela durou na agenda. */
data class SleepAgenda(
    val title: String,
    val agendaMinutes: Int?,
)

fun sleepAgendaOfArtifact(tasks: List<ArtifactTaskLink>): SleepAgenda? {
    val task = tasks.firstOrNull { it.startedAt != null } ?: return null
    val start = task.startedAt ?: return null
    val finish: Instant? = task.estimatedFinishAt
    return SleepAgenda(
        title = dateLineOf(start, finish),
        agendaMinutes = finish?.let { minutesBetween(start, it) },
    )
}

internal fun minutesBetween(
    from: Instant,
    to: Instant,
): Int =
    Duration
        .between(from, to)
        .toMillis()
        .let { Math.round(it / MILLIS_PER_MINUTE).toInt() }
        .coerceAtLeast(0)

private const val MILLIS_PER_MINUTE = 60_000.0
