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
        ArtifactType.WalkingRunning -> "Caminhada ou corrida"
        ArtifactType.Treadmill -> "Esteira"
        ArtifactType.FreeTraining -> "Treino livre"
        ArtifactType.Workout -> "Exercício"
        ArtifactType.Skill -> "Skill"
        ArtifactType.Agent -> "Agente"
        ArtifactType.Router -> "Roteador"
        ArtifactType.Unknown -> "Artefato"
    }

/** O nome do tipo na seção e na cápsula, pelo código da API; o tipo que o app não conhece é "Artefato". */
fun artifactTypeName(code: String): String = artifactTypeLabel(ArtifactType.fromCode(code))

/**
 * O matiz (oklch, em graus) da cápsula de cada tipo, o `TYPE_HUES` do web: a luminosidade e o croma vêm do tema
 * (`kindLightness`, `kindChroma`), só o matiz muda. Os tipos que a exploração antecipa (imagem, vídeo, áudio, PDF, página
 * salva e código) já estão aqui; o que não estiver sai na cápsula neutra.
 */
private val TYPE_HUES: Map<String, Double> =
    mapOf(
        "text" to 187.8,
        "image" to 198.0,
        "video" to 22.0,
        "audio" to 342.0,
        "pdf" to 10.0,
        "web_clip" to 170.0,
        "code" to 230.0,
        "news" to 212.0,
        "email_summary" to 38.0,
        "whatsapp_summary" to 152.0,
        "youtube_transcript" to 14.0,
        "food" to 72.0,
        "sleep" to 287.8,
        "training" to 134.8,
        "walking_running" to 134.8,
        "treadmill" to 232.5,
        "free_training" to 38.0,
        "workout" to 232.5,
        "skill" to 212.0,
        "agent" to 187.8,
        "router" to 252.0,
    )

/** O matiz da cápsula do tipo; nulo quando o app não conhece o tipo, para a cápsula sair neutra. */
fun artifactTypeHue(code: String): Double? = TYPE_HUES[code]

/**
 * O tipo que escolhe o ícone da folha: a refeição usa o da tarefa de refeição (`meal`), o treino e o sono os das
 * tarefas de mesmo nome. O exercício tem desenho próprio, diferente do treino.
 */
fun artifactVisualType(type: ArtifactType): String =
    when (type) {
        ArtifactType.Food -> "meal"
        else -> type.code
    }

/** "0 artefatos", "1 artefato", "3 artefatos": a contagem do topo da lista, como o "N tarefas para agora" de Tarefas. */
fun artifactCountLabel(count: Int): String = "$count ${if (count == 1) "artefato" else "artefatos"}"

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
