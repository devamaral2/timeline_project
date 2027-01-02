package app.braid.mobile.domain.artifact

/** O rótulo do tipo na tela: o texto é "Nota", o alimento "Refeição". */
fun artifactTypeLabel(type: ArtifactType): String =
    when (type) {
        ArtifactType.Text -> "Nota"
        ArtifactType.News -> "Notícias"
        ArtifactType.EmailSummary -> "Resumo de e-mail"
        ArtifactType.WhatsAppSummary -> "Resumo de WhatsApp"
        ArtifactType.YoutubeTranscript -> "Transcrição"
        ArtifactType.WebPage -> "Página"
        ArtifactType.Food -> "Refeição"
        ArtifactType.Sleep -> "Sono"
        ArtifactType.Training -> "Treino"
        ArtifactType.WalkingRunning -> "Caminhada ou corrida"
        ArtifactType.Treadmill -> "Esteira"
        ArtifactType.FreeTraining -> "Treino livre"
        ArtifactType.Workout -> "Exercício"
        ArtifactType.Custom -> "Registro"
        ArtifactType.Skill -> "Skill"
        ArtifactType.Agent -> "Agente"
        ArtifactType.Router -> "Roteador"
        ArtifactType.Unknown -> "Artefato"
    }

/** O nome do tipo na seção e na cápsula, pelo código da API; o tipo que o app não conhece é "Artefato". */
fun artifactTypeName(code: String): String = artifactTypeLabel(ArtifactType.fromCode(code))

/** O nome do tipo de um artefato: o registro de um tipo da pessoa leva o nome que ela deu. */
fun artifactTypeName(artifact: Artifact): String = artifact.customType?.name ?: artifactTypeName(artifact.typeCode)

/**
 * O matiz (oklch, em graus) da cápsula de cada tipo, o `TYPE_HUES` do web: a luminosidade e o croma vêm do tema
 * (`kindLightness`, `kindChroma`), só o matiz muda. Os tipos que a exploração antecipa (imagem, vídeo, áudio, PDF e
 * código) já estão aqui; o que não estiver sai na cápsula neutra.
 */
private val TYPE_HUES: Map<String, Double> =
    mapOf(
        "text" to 187.8,
        "image" to 198.0,
        "video" to 22.0,
        "audio" to 342.0,
        "pdf" to 10.0,
        "web_page" to 170.0,
        "code" to 230.0,
        "news" to 212.0,
        "email_summary" to 38.0,
        "whatsapp_summary" to 152.0,
        "youtube_transcript" to 14.0,
        "food" to 72.0,
        "sleep" to 287.8,
        "training" to 134.8,
        "walking_running" to 118.0,
        "treadmill" to 232.5,
        "free_training" to 52.0,
        "workout" to 205.0,
        "skill" to 265.0,
        "agent" to 318.0,
        "router" to 252.0,
    )

/** O matiz da cápsula do tipo; nulo quando o app não conhece o tipo, para a cápsula sair neutra. */
fun artifactTypeHue(code: String): Double? = TYPE_HUES[code]

/** O matiz do tipo de um artefato: o do tipo da pessoa, quando ele é um. */
fun artifactTypeHue(artifact: Artifact): Double? = artifact.customType?.hue ?: artifactTypeHue(artifact.typeCode)

/**
 * A tela do servidor com o que o Android já fazia de outro jeito que o web: a cor do treino do relógio é a da cápsula do
 * tipo, e os números do sono são do tamanho dos da refeição.
 */
fun artifactScreenOf(artifact: Artifact): ArtifactView? {
    val view = artifact.view ?: return null
    val hue = view.hue?.let { artifactTypeHue(artifact) ?: it }
    if (artifact.type != ArtifactType.Sleep) return view.copy(hue = hue)
    return view.copy(hue = hue, blocks = view.blocks.map { if (it is ViewBlock.Figures) it.copy(large = true) else it })
}

/**
 * O tipo que escolhe o ícone da folha: a refeição usa o da tarefa de refeição (`meal`), o treino e o sono os das
 * tarefas de mesmo nome. O exercício tem desenho próprio, diferente do treino.
 * O tipo da pessoa leva o desenho que ela escolheu, lido em `DocumentIcons`.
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
