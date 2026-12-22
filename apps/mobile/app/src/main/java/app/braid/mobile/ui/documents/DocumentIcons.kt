package app.braid.mobile.ui.documents

import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.core.designsystem.svgRect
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
            else -> letterA
        }

    /**
     * O ícone do artefato na lista "Produziu" do pedido (`noteTypeIcon` do web): o do tipo quando o contrato o diz; sem tipo,
     * na nota de texto e no tipo desconhecido, a folha de texto.
     */
    fun producedGlyph(type: ArtifactType?): List<SvgPart> =
        when (type) {
            null, ArtifactType.Text, ArtifactType.Unknown -> BraidIcons.fileText
            else -> glyph(type)
        }
}
