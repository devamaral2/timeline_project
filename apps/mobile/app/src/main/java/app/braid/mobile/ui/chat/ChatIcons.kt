package app.braid.mobile.ui.chat

import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgCircle

/** Os ícones do chat: os mesmos SVG do web (lucide), na grade de 24, com o `d` copiado. */
internal object ChatIcons {
    val retry = listOf(SvgPart("M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"), SvgPart("M3 3v5h5"))

    /** O `Send` do lucide: "Enviar mesmo assim", na recusa por dado sensível. */
    val send =
        listOf(
            SvgPart(
                "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 " +
                    "1.112 1.11z",
            ),
            SvgPart("m21.854 2.147-10.94 10.939"),
        )
    val arrowUpRight = listOf(SvgPart("M7 7h10v10"), SvgPart("M7 17 17 7"))
    val copy =
        listOf(
            SvgPart("M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z"),
            SvgPart("M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"),
        )

    /** O `Terminal` do lucide: a linha de um comando do Claude Code da assinatura na barra "/". */
    val terminal = listOf(SvgPart("M12 19h8"), SvgPart("m4 17 6-6-6-6"))

    val bell = listOf(SvgPart("M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"), SvgPart("M10.3 21a1.94 1.94 0 0 0 3.4 0"))
    val settings =
        listOf(
            SvgPart(
                "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 " +
                    ".73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 " +
                    "2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l" +
                    ".15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 " +
                    "0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",
            ),
            SvgPart(svgCircle(12f, 12f, 3f)),
        )

    // Os tipos de entrada do rastro.
    val traceRouting =
        listOf(SvgPart("M16 3h5v5"), SvgPart("M8 3H3v5"), SvgPart("M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"), SvgPart("m15 9 6-6"))
    val traceThought =
        listOf(
            SvgPart("M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"),
            SvgPart("M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"),
            SvgPart("M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"),
        )
    val traceMessage =
        listOf(SvgPart("M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"), SvgPart("M13 8H7"), SvgPart("M17 12H7"))
    val traceAnswer = listOf(SvgPart("M20 4v7a4 4 0 0 1-4 4H4"), SvgPart("m9 10-5 5 5 5"))
    val traceCompaction =
        listOf(
            SvgPart("M12 22v-6"),
            SvgPart("M12 8V2"),
            SvgPart("M4 12H2"),
            SvgPart("M10 12H8"),
            SvgPart("M16 12h-2"),
            SvgPart("M22 12h-2"),
            SvgPart("m15 19-3-3-3 3"),
            SvgPart("m15 5-3 3-3-3"),
        )
    val traceExternalWrite =
        listOf(SvgPart("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"), SvgPart("m17 8-5-5-5 5"), SvgPart("M12 3v12"))
    val traceRound =
        listOf(
            SvgPart("M12 3l9 4.5-9 4.5-9-4.5z"),
            SvgPart("M3 12l9 4.5 9-4.5"),
            SvgPart("M3 16.5l9 4.5 9-4.5"),
        )
}
