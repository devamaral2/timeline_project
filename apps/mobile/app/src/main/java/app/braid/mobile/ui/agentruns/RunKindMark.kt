package app.braid.mobile.ui.agentruns

import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgLine
import app.braid.mobile.core.designsystem.svgRect
import app.braid.mobile.domain.agentrun.runKindIcon
import app.braid.mobile.ui.taskedit.TaskEditIcons

/** Os ícones do lucide-react de `RunKindMark` do web que `BraidIcons` ainda não tem, na grade de 24. */
private object RunKindIcons {
    val rocket =
        listOf(
            SvgPart("M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"),
            SvgPart("M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09"),
            SvgPart("M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z"),
            SvgPart("M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05"),
        )

    val audioLines =
        listOf(
            SvgPart("M2 10v3"),
            SvgPart("M6 6v11"),
            SvgPart("M10 3v18"),
            SvgPart("M14 8v7"),
            SvgPart("M18 5v13"),
            SvgPart("M22 10v3"),
        )

    val bookmark =
        listOf(
            SvgPart(
                "M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z",
            ),
        )

    val monitor =
        listOf(
            SvgPart(svgRect(2f, 3f, 20f, 14f, 2f)),
            SvgPart(svgLine(8f, 21f, 16f, 21f)),
            SvgPart(svgLine(12f, 17f, 12f, 21f)),
        )

    val utensils =
        listOf(
            SvgPart("M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"),
            SvgPart("M7 2v20"),
            SvgPart("M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"),
        )
}

/** O desenho de cada tipo de execução (`RunKindIcon` do web); o código vem de [runKindIcon]. */
private fun runKindParts(icon: String): List<SvgPart> =
    when (icon) {
        "chat" -> BraidIcons.messageSquare
        "deploy" -> RunKindIcons.rocket
        "scheduled" -> BraidIcons.clock
        "audio" -> RunKindIcons.audioLines
        "bookmark" -> RunKindIcons.bookmark
        "desktop" -> RunKindIcons.monitor
        "edit" -> TaskEditIcons.pencil
        "food" -> RunKindIcons.utensils
        "file" -> BraidIcons.fileText
        else -> BraidIcons.bot
    }

/** O ícone do tipo da execução (conversa, agente, deploy, agendada...), o `RunKindMark` do web: decorativo, o nome vem ao lado. */
@Composable
fun RunKindMark(
    kind: String,
    modifier: Modifier = Modifier,
    size: Dp = 14.dp,
    color: Color = LocalContentColor.current,
) {
    SvgIcon(runKindParts(runKindIcon(kind)), modifier = modifier, size = size, color = color, strokeWidth = 1.9f)
}
