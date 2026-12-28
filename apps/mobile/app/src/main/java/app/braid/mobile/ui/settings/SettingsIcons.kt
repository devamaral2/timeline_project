package app.braid.mobile.ui.settings

import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.core.designsystem.svgRect

/** Os ícones da tela de configurações: os mesmos SVG do web (lucide), na grade de 24. */
internal object SettingsIcons {
    val moon =
        listOf(
            SvgPart("M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"),
        )
    val sunMoon =
        listOf(
            SvgPart("M12 2v2"),
            SvgPart("M14.837 16.385a6 6 0 1 1-7.223-7.222c.624-.147.97.66.715 1.248a4 4 0 0 0 5.26 5.259c.589-.255 1.396.09 1.248.715"),
            SvgPart("M16 12a4 4 0 0 0-4-4"),
            SvgPart("m19 5-1.256 1.256"),
            SvgPart("M20 12h2"),
        )
    val sun =
        listOf(
            SvgPart(svgCircle(12f, 12f, 4f)),
            SvgPart("M12 2v2"),
            SvgPart("M12 20v2"),
            SvgPart("m4.93 4.93 1.41 1.41"),
            SvgPart("m17.66 17.66 1.41 1.41"),
            SvgPart("M2 12h2"),
            SvgPart("M20 12h2"),
            SvgPart("m6.34 17.66-1.41 1.41"),
            SvgPart("m19.07 4.93-1.41 1.41"),
        )
    val logOut = listOf(SvgPart("m16 17 5-5-5-5"), SvgPart("M21 12H9"), SvgPart("M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"))
    val mic =
        listOf(
            SvgPart("M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"),
            SvgPart("M19 10v2a7 7 0 0 1-14 0v-2"),
            SvgPart("M12 19v3"),
        )

    /** `KeyRound` do lucide. */
    val key =
        listOf(
            SvgPart(
                "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1" +
                    "a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
            ),
            SvgPart(svgCircle(16.5f, 7.5f, 0.5f), fill = true),
        )

    /** `Sparkles` do lucide. */
    val bot =
        listOf(
            SvgPart("M12 8V4H8"),
            SvgPart(svgRect(4f, 8f, 16f, 12f, 2f)),
            SvgPart("M2 14h2"),
            SvgPart("M20 14h2"),
            SvgPart("M15 13v2"),
            SvgPart("M9 13v2"),
        )
    val sparkles =
        listOf(
            SvgPart(
                "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051" +
                    "a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051" +
                    "a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z",
            ),
            SvgPart("M20 2v4"),
            SvgPart("M22 4h-4"),
            SvgPart(svgCircle(4f, 20f, 2f)),
        )
    val gitBranch =
        listOf(SvgPart("M15 6a9 9 0 0 0-9 9V3"), SvgPart(svgCircle(18f, 6f, 3f)), SvgPart(svgCircle(6f, 18f, 3f)))
    val vault =
        listOf(
            SvgPart(svgRect(3f, 3f, 18f, 18f, 2f)),
            SvgPart(svgCircle(7.5f, 7.5f, 0.5f), fill = true),
            SvgPart("m7.9 7.9 2.7 2.7"),
            SvgPart(svgCircle(16.5f, 7.5f, 0.5f), fill = true),
            SvgPart("m13.4 10.6 2.7-2.7"),
            SvgPart(svgCircle(7.5f, 16.5f, 0.5f), fill = true),
            SvgPart("m7.9 16.1 2.7-2.7"),
            SvgPart(svgCircle(16.5f, 16.5f, 0.5f), fill = true),
            SvgPart("m13.4 13.4 2.7 2.7"),
            SvgPart(svgCircle(12f, 12f, 2f)),
        )
    val monitor = listOf(SvgPart(svgRect(2f, 3f, 20f, 14f, 2f)), SvgPart("M8 21h8"), SvgPart("M12 17v4"))
    val plug =
        listOf(
            SvgPart("M12 22v-5"),
            SvgPart("M9 8V2"),
            SvgPart("M15 8V2"),
            SvgPart("M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"),
        )

    /** O `FolderOpen` do lucide: a linha "Abrir pasta" das Configurações. */
    val folderOpen =
        listOf(
            SvgPart(
                "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9" +
                    "a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
            ),
        )

    /** O `Folder` do lucide: uma pasta na lista de "Abrir pasta". */
    val folder =
        listOf(
            SvgPart(
                "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
            ),
        )

    /** O `FolderGit2` do lucide: a pasta que tem um repositório git. */
    val folderGit2 =
        listOf(
            SvgPart("M18 19a5 5 0 0 1-5-5v8"),
            SvgPart("M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5"),
            SvgPart(svgCircle(13f, 12f, 2f)),
            SvgPart(svgCircle(20f, 19f, 2f)),
        )
}
