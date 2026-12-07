package app.braid.mobile.ui.documents

import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgCircle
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

    /** O ícone do YouTube do lucide: a transcrição. */
    val youtube =
        listOf(
            SvgPart(
                "M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 " +
                    "2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17",
            ),
            SvgPart("m10 15 5-3-5-3z"),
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
            SvgPart("M5 16h13a2.5 2.5 0 0 1 0 5H5a2.5 2.5 0 0 1 0-5z"),
            SvgPart("M16 16l3-12h-5"),
            SvgPart("M6.5 18.5h.01"),
            SvgPart("M16.5 18.5h.01"),
        )

    /** Treino livre: o coração com o pulso. */
    val pulse =
        listOf(
            SvgPart(
                "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5" +
                    "c0 2.3 1.5 4.05 3 5.5l7 7z",
            ),
            SvgPart("M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"),
        )

    /**
     * O ícone do tipo na linha da lista: o do tipo de tarefa nas estruturadas, o do arquivo nas do Hermes, o próprio das
     * notícias, do resumo de e-mail e da transcrição, a letra no texto e no tipo desconhecido.
     */
    fun glyph(type: ArtifactType): List<SvgPart> =
        when (val visual = artifactVisualType(type)) {
            "meal", "training", "sleep" -> BraidIcons.taskKind(visual)
            "skill" -> BraidIcons.taskKind("build_request")
            "agent" -> BraidIcons.bot
            "router" -> compass
            "workout" -> movement
            "walking_running" -> route
            "treadmill" -> treadmill
            "free_training" -> pulse
            "news" -> newspaper
            "email_summary" -> letter
            "whatsapp_summary" -> chat
            "youtube_transcript" -> youtube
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
