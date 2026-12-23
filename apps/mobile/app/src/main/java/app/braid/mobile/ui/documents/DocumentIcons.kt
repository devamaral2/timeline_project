package app.braid.mobile.ui.documents

import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.core.designsystem.svgRect
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.artifactVisualType

/** Os desenhos dos artefatos, os mesmos SVG do web (`type-icons.tsx`, `NoteSheet.tsx` e o lucide). */
object DocumentIcons {
    /** A letra A da nota de texto, a traço na grade de 24. */
    val letterA = listOf(SvgPart("m4.5 20 7.5-16 7.5 16"), SvgPart("M7.3 14h9.4"))

    /** "Jornal": as notícias. */
    val newspaper =
        listOf(
            SvgPart("M4 5.5h13v13a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z"),
            SvgPart("M17 9.5h2.5a1.5 1.5 0 0 1 1.5 1.5v7.5a2 2 0 0 1-2 2"),
            SvgPart("M7.5 9h6"),
            SvgPart("M7.5 12.5h6"),
            SvgPart("M7.5 16h3.5"),
        )

    /** "Carta": o resumo de e-mail. */
    val letter =
        listOf(
            SvgPart("M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"),
            SvgPart("M3.5 7.5l8.5 6 8.5-6"),
        )

    /** O balão de conversa do lucide: o resumo do WhatsApp. */
    val chat =
        listOf(
            SvgPart("M7.9 20A9 9 0 1 0 4 16.1L2 22Z"),
        )

    /** A transcrição: a tela do vídeo com o botão de tocar. */
    val transcript =
        listOf(
            SvgPart(svgRect(2.5f, 5.5f, 19f, 13f, 4f)),
            SvgPart("M10 9.2v5.6l4.8-2.8z"),
        )

    /** A skill: a chave de boca. */
    val skill =
        listOf(
            SvgPart(
                "M14.5 3.5a5 5 0 0 0-4.7 6.7L3.6 16.4a2.2 2.2 0 0 0 3.1 3.1l6.2-6.2A5 5 0 0 0 19.8 8l-3 3-3.3-.5-.5-3.3 3-3" +
                    "a5 5 0 0 0-1.5-.7z",
            ),
        )

    /** O agente: a cabeça do robô, com a antena e os olhos. */
    val agent =
        listOf(
            SvgPart(svgRect(4f, 8f, 16f, 11.5f, 3f)),
            SvgPart("M12 8V4.5"),
            SvgPart("M9.2 13.5h.01"),
            SvgPart("M14.8 13.5h.01"),
        )

    /** "Bússola": o roteador. */
    val compass =
        listOf(
            SvgPart(svgCircle(12f, 12f, 8.5f)),
            SvgPart("M15.75 8.25l-1.9 5.6-5.6 1.9 1.9-5.6z"),
        )

    /** "Movimento": o exercício, uma figura de braços erguidos. */
    val movement =
        listOf(
            SvgPart(svgCircle(12f, 4.5f, 2f)),
            SvgPart("M5.5 7.5l6.5 3 6.5-3"),
            SvgPart("M12 10.5V15"),
            SvgPart("M7.5 21l4.5-6 4.5 6"),
        )

    /** Caminhada ou corrida: o trajeto entre a largada e a chegada. */
    val route =
        listOf(
            SvgPart(svgCircle(6f, 19f, 2f)),
            SvgPart(svgCircle(18f, 5f, 2f)),
            SvgPart("M8 19h8.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H16"),
        )

    /** Esteira: a lona vista de lado e o painel. */
    val treadmill =
        listOf(
            SvgPart("M4 17h14.5a2 2 0 0 1 0 4H4"),
            SvgPart("M16 17l3-12.5h-4"),
        )

    /** Treino livre: o coração com o pulso. */
    val pulse =
        listOf(
            SvgPart("M12 20s-8-4.6-8-10.2A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 8 2.4C20 15.4 12 20 12 20z"),
            SvgPart("M7.5 12.5h2.5l1.5-2.5 2 4 1.5-1.5h1.5"),
        )

    /** Os tipos que o domínio ainda vai gravar, pelo código da API: o `OWN_ICONS` do web já os desenha. */
    private val planned: Map<String, List<SvgPart>> =
        mapOf(
            // Imagem: a foto com o morro e o sol.
            "image" to
                listOf(
                    SvgPart(svgRect(3f, 4.5f, 18f, 15f, 3f)),
                    SvgPart("M3.5 17l5-5 4 4 2.5-2.5 5.5 5"),
                    SvgPart(svgCircle(15.5f, 9f, 1.6f)),
                ),
            // Vídeo: a filmadora.
            "video" to listOf(SvgPart(svgRect(3f, 6f, 12.5f, 12f, 2.5f)), SvgPart("M15.5 10.5 21 7.5v9l-5.5-3")),
            // Áudio: a onda do som.
            "audio" to
                listOf(
                    SvgPart("M4 10v4"),
                    SvgPart("M8 6.5v11"),
                    SvgPart("M12 3.5v17"),
                    SvgPart("M16 6.5v11"),
                    SvgPart("M20 10v4"),
                ),
            // PDF: a folha com o canto dobrado e duas linhas.
            "pdf" to listOf(SvgPart("M6 3h8l5 5v13H6z"), SvgPart("M14 3v5h5"), SvgPart("M9 14.5h6"), SvgPart("M9 17.5h4")),
            // Página salva: o globo.
            "web_clip" to
                listOf(
                    SvgPart(svgCircle(12f, 12f, 9f)),
                    SvgPart("M3 12h18"),
                    SvgPart("M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"),
                ),
            // Código: os dois sinais.
            "code" to listOf(SvgPart("m8.5 7-5 5 5 5"), SvgPart("m15.5 7 5 5-5 5")),
        )

    /** Os desenhos que um tipo da pessoa pode ter (`CustomArtifactIcon`), os mesmos do lucide. */
    private val custom: Map<String, List<SvgPart>> =
        mapOf(
            "activity" to
                listOf(
                    SvgPart(
                        "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
                    ),
                ),
            "book" to
                listOf(
                    SvgPart("M12 7v14"),
                    SvgPart(
                        "M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
                    ),
                ),
            "calendar" to listOf(SvgPart("M8 2v4"), SvgPart("M16 2v4"), SvgPart(svgRect(3f, 4f, 18f, 18f, 2f)), SvgPart("M3 10h18")),
            "camera" to
                listOf(
                    SvgPart(
                        "M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z",
                    ),
                    SvgPart(svgCircle(12f, 13f, 3f)),
                ),
            "car" to
                listOf(
                    SvgPart(
                        "M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2",
                    ),
                    SvgPart(svgCircle(7f, 17f, 2f)),
                    SvgPart("M9 17h6"),
                    SvgPart(svgCircle(17f, 17f, 2f)),
                ),
            "chart" to listOf(SvgPart("M3 3v16a2 2 0 0 0 2 2h16"), SvgPart("M18 17V9"), SvgPart("M13 17V5"), SvgPart("M8 17v-3")),
            "coffee" to
                listOf(
                    SvgPart("M10 2v2"),
                    SvgPart("M14 2v2"),
                    SvgPart("M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"),
                    SvgPart("M6 2v2"),
                ),
            "dumbbell" to
                listOf(
                    SvgPart(
                        "M17.596 12.768a2 2 0 1 0 2.829-2.829l-1.768-1.767a2 2 0 0 0 2.828-2.829l-2.828-2.828a2 2 0 0 0-2.829 2.828l-1.767-1.768a2 2 0 1 0-2.829 2.829z",
                    ),
                    SvgPart("m2.5 21.5 1.4-1.4"),
                    SvgPart("m20.1 3.9 1.4-1.4"),
                    SvgPart(
                        "M5.343 21.485a2 2 0 1 0 2.829-2.828l1.767 1.768a2 2 0 1 0 2.829-2.829l-6.364-6.364a2 2 0 1 0-2.829 2.829l1.768 1.767a2 2 0 0 0-2.828 2.829z",
                    ),
                    SvgPart("m9.6 14.4 4.8-4.8"),
                ),
            "flag" to
                listOf(
                    SvgPart(
                        "M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528",
                    ),
                ),
            "heart" to
                listOf(
                    SvgPart(
                        "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5",
                    ),
                ),
            "home" to
                listOf(
                    SvgPart("M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"),
                    SvgPart("M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"),
                ),
            "leaf" to
                listOf(
                    SvgPart("M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"),
                    SvgPart("M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"),
                ),
            "map" to
                listOf(
                    SvgPart("M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"),
                    SvgPart(svgCircle(12f, 10f, 3f)),
                ),
            "mountain" to listOf(SvgPart("m8 3 4 8 5-5 5 15H2L8 3z")),
            "music" to listOf(SvgPart("M9 18V5l12-2v13"), SvgPart(svgCircle(6f, 18f, 3f)), SvgPart(svgCircle(18f, 16f, 3f))),
            "paw" to
                listOf(
                    SvgPart(svgCircle(11f, 4f, 2f)),
                    SvgPart(svgCircle(18f, 8f, 2f)),
                    SvgPart(svgCircle(20f, 16f, 2f)),
                    SvgPart("M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"),
                ),
            "star" to
                listOf(
                    SvgPart(
                        "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
                    ),
                ),
            "wallet" to
                listOf(
                    SvgPart("M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"),
                    SvgPart("M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"),
                ),
        )

    /** O desenho de um tipo da pessoa; o nome que o app não conhece, ou a falta dele, sai na estrela. */
    private fun customGlyph(name: String?): List<SvgPart> = custom[name] ?: custom.getValue("star")

    /** O desenho da cápsula de um artefato: o que a pessoa escolheu para o tipo dela, ou o do tipo do app. */
    fun capsuleGlyph(artifact: Artifact): List<SvgPart> =
        artifact.customType?.let { customGlyph(it.icon) } ?: capsuleGlyph(artifact.typeCode)

    /** O desenho da cápsula, pelo código da API: o dos tipos previstos ou o do tipo que o app lê. */
    fun capsuleGlyph(typeCode: String): List<SvgPart> = planned[typeCode] ?: glyph(ArtifactType.fromCode(typeCode))

    /**
     * O ícone do tipo na linha da lista: o do tipo de tarefa nas estruturadas, o do arquivo nas do Hermes, o próprio das
     * notícias, do resumo de e-mail e da transcrição, a letra no texto e no tipo desconhecido.
     */
    fun glyph(type: ArtifactType): List<SvgPart> =
        when (val visual = artifactVisualType(type)) {
            "meal", "training", "sleep" -> BraidIcons.taskKind(visual)
            "skill" -> skill
            "agent" -> agent
            "router" -> compass
            "workout" -> movement
            "walking_running" -> route
            "treadmill" -> treadmill
            "free_training" -> pulse
            "news" -> newspaper
            "email_summary" -> letter
            "whatsapp_summary" -> chat
            "youtube_transcript" -> transcript
            "custom" -> customGlyph(null)
            else -> letterA
        }

    /**
     * O ícone do artefato na lista "Produziu" do pedido (`noteTypeIcon` do web): o do tipo quando o contrato o diz; sem tipo,
     * na nota de texto e no tipo desconhecido, a folha de texto.
     */
    fun producedGlyph(artifact: Artifact): List<SvgPart> = artifact.customType?.let { customGlyph(it.icon) } ?: producedGlyph(artifact.type)

    fun producedGlyph(type: ArtifactType?): List<SvgPart> =
        when (type) {
            null, ArtifactType.Text, ArtifactType.Unknown -> BraidIcons.fileText
            else -> glyph(type)
        }
}
