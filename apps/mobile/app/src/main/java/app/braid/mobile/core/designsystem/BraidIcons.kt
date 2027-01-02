package app.braid.mobile.core.designsystem

/*
 * Os ícones do web como dados: o `d` e as formas de cada SVG, copiados de
 * `components/ui/nav-icons.tsx`, `components/ui/type-icons.tsx`, `components/tasks/task-kind-mark.tsx` e do
 * lucide-react (o robô e as setas). Na grade de 24.
 */
object BraidIcons {
    /** Tarefas: a caixa aberta num canto, com o check saindo por ele. */
    val tasksNav =
        listOf(
            SvgPart("M20.5 12v6.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2H15"),
            SvgPart("M8 11l3.5 3.5L21.5 4"),
        )

    /** Execuções: o robô de uma cabeça só, com a antena e os dois olhos (`RunsNavIcon` do web). */
    val runsNav =
        listOf(
            SvgPart("M12 3v3"),
            SvgPart(svgRect(4f, 6f, 16f, 13f, 3.5f)),
            SvgPart("M9 12v1.5M15 12v1.5"),
            SvgPart("M9.5 16.5h5"),
        )

    /** Agenda: o calendário com um só dia marcado, à esquerda. */
    val agendaNav =
        listOf(
            SvgPart("M8 2v4M16 2v4M3 10h18"),
            SvgPart(svgRect(3f, 4f, 18f, 18f, 2f)),
            SvgPart(svgRect(6.25f, 13.25f, 4.75f, 4.75f, 1.3f), fill = true),
        )

    /** Artefatos: "Camadas", três camadas empilhadas (`ArtifactsNavIcon` do web). */
    val documentsNav =
        listOf(
            SvgPart("M12 3l9 4.5-9 4.5-9-4.5z"),
            SvgPart("M3 12l9 4.5 9-4.5"),
            SvgPart("M3 16.5l9 4.5 9-4.5"),
        )

    val chevronDown = listOf(SvgPart("m6 9 6 6 6-6"))
    val chevronLeft = listOf(SvgPart("m15 18-6-6 6-6"))
    val chevronRight = listOf(SvgPart("m9 18 6-6-6-6"))
    val chevronUp = listOf(SvgPart("m18 15-6-6-6 6"))
    val chevronsDown = listOf(SvgPart("m7 6 5 5 5-5"), SvgPart("m7 13 5 5 5-5"))

    val arrowLeft = listOf(SvgPart("m12 19-7-7 7-7"), SvgPart("M19 12H5"))

    /** O `ArrowRight` do lucide: "Continuar de onde parou". */
    val arrowRight = listOf(SvgPart("M5 12h14"), SvgPart("m12 5 7 7-7 7"))
    val search = listOf(SvgPart(svgCircle(11f, 11f, 8f)), SvgPart("m21 21-4.3-4.3"))
    val arrowUp = listOf(SvgPart("m5 12 7-7 7 7"), SvgPart("M12 19V5"))

    /** O `ArrowUpRight` do lucide: abre a matéria de uma ficha de notícia, fora do app. */
    val arrowUpRight = listOf(SvgPart("M7 7h10v10"), SvgPart("M7 17 17 7"))

    /** O `Clock` do lucide: o prazo de uma ficha de resumo de e-mail. */
    val clock = listOf(SvgPart(svgCircle(12f, 12f, 10f)), SvgPart("M12 6v6l4 2"))

    /** O `X` do lucide: fecha, remove, e marca o pedido que falhou. */
    val close = listOf(SvgPart("M18 6 6 18"), SvgPart("m6 6 12 12"))
    val plus = listOf(SvgPart("M5 12h14"), SvgPart("M12 5v14"))

    /** Escrever, a mesma caneta dos ícones de agente; e instalar o que vem de fora. */
    val penLine = AGENT_ICONS.getValue("pen-line")

    /** O `Toolbox` do lucide: as ferramentas do app na ficha de um agente. */
    val toolbox =
        listOf(
            SvgPart("M16 12v4"),
            SvgPart(
                "M16 6a2 2 0 0 1 1.414.586l4 4A2 2 0 0 1 22 12v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 .586-1.414l4-4" +
                    "A2 2 0 0 1 8 6z",
            ),
            SvgPart("M16 6V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"),
            SvgPart("M2 14h20"),
            SvgPart("M8 12v4"),
        )

    /** O `SquareSlash` do lucide: os comandos do chat. */
    val squareSlash = listOf(SvgPart(svgRect(3f, 3f, 18f, 18f, 2f)), SvgPart("M9 15 15 9"))

    /** Servidor MCP: a marca do protocolo, cheia em vez de a traço. */
    val mcp =
        listOf(
            SvgPart(
                "M13.85 0a4.16 4.16 0 0 0-2.95 1.217L1.456 10.66a.835.835 0 0 0 0 1.18.835.835 0 0 0 1.18 0l9.442-9.442" +
                    "a2.49 2.49 0 0 1 3.541 0 2.49 2.49 0 0 1 0 3.541L8.59 12.97l-.1.1a.835.835 0 0 0 0 1.18.835.835 0 0 0 1.18 0" +
                    "l.1-.098 7.03-7.034a2.49 2.49 0 0 1 3.542 0l.049.05a2.49 2.49 0 0 1 0 3.54l-8.54 8.54a1.96 1.96 0 0 0 0 2.755" +
                    "l1.753 1.753a.835.835 0 0 0 1.18 0 .835.835 0 0 0 0-1.18l-1.753-1.753a.266.266 0 0 1 0-.394l8.54-8.54" +
                    "a4.185 4.185 0 0 0 0-5.9l-.05-.05a4.16 4.16 0 0 0-2.95-1.218c-.2 0-.401.02-.6.048a4.17 4.17 0 0 0-1.17-3.552" +
                    "A4.16 4.16 0 0 0 13.85 0m0 3.333a.84.84 0 0 0-.59.245L6.275 10.56" +
                    "a4.186 4.186 0 0 0 0 5.902 4.186 4.186 0 0 0 5.902 0L19.16 9.48a.835.835 0 0 0 0-1.18.835.835 0 0 0-1.18 0" +
                    "l-6.985 6.984a2.49 2.49 0 0 1-3.54 0 2.49 2.49 0 0 1 0-3.54l6.983-6.985" +
                    "a.835.835 0 0 0 0-1.18.84.84 0 0 0-.59-.245",
                fill = true,
            ),
        )

    val download = listOf(SvgPart("M12 15V3"), SvgPart("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"), SvgPart("m7 10 5 5 5-5"))
    val circle = listOf(SvgPart(svgCircle(12f, 12f, 10f)))

    /** O `Image` do lucide: a imagem do artefato que espera a pessoa pedir. */
    val image =
        listOf(
            SvgPart(svgRect(3f, 3f, 18f, 18f, 2f)),
            SvgPart(svgCircle(9f, 9f, 2f)),
            SvgPart("m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"),
        )

    /** O triângulo do play, cheio: o vídeo do YouTube que abre fora do app. */
    val play = listOf(SvgPart("M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z", fill = true))

    /** O `Loader` aberto do lucide: o pedido em andamento. */
    val spinner = listOf(SvgPart("M21 12a9 9 0 1 1-6.219-8.56"))

    /** O `MessageSquare` do lucide: o pedido, a mensagem. */
    val messageSquare = listOf(SvgPart("M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"))

    /** O `Wrench` do lucide: a ferramenta, o pedido de construir. */
    val wrench =
        listOf(
            SvgPart(
                "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91" +
                    "a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",
            ),
        )

    /** O `FileText` do lucide: o artefato de texto, o arquivo. */
    val fileText =
        listOf(
            SvgPart("M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"),
            SvgPart("M14 2v4a2 2 0 0 0 2 2h4"),
            SvgPart("M10 9H8"),
            SvgPart("M16 13H8"),
            SvgPart("M16 17H8"),
        )

    /** O `FolderOpen` do lucide. */
    val folderOpen =
        listOf(
            SvgPart(
                "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9" +
                    "a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
            ),
        )

    /** O `CalendarDays` do lucide. */
    val calendarDays =
        listOf(
            SvgPart("M8 2v4"),
            SvgPart("M16 2v4"),
            SvgPart(svgRect(3f, 4f, 18f, 18f, 2f)),
            SvgPart("M3 10h18"),
            SvgPart("M8 14h.01"),
            SvgPart("M12 14h.01"),
            SvgPart("M16 14h.01"),
            SvgPart("M8 18h.01"),
            SvgPart("M12 18h.01"),
            SvgPart("M16 18h.01"),
        )

    /** O `Check` do lucide: marca a opção atual numa lista de escolha. */
    val check = listOf(SvgPart("M20 6 9 17l-5-5"))

    /** O `Archive` do lucide: Finalizar / Finalizadas. */
    val archive =
        listOf(
            SvgPart(svgRect(2f, 3f, 20f, 5f, 1f)),
            SvgPart("M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"),
            SvgPart("M10 12h4"),
        )

    /** O `Bookmark` do lucide: Reservar / Reservadas. */
    val bookmark = listOf(SvgPart("m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"))

    /** O `BookmarkPlus` do lucide: guardar o artefato em Salvos (o gesto da linha). */
    val bookmarkPlus = bookmark + listOf(SvgPart("M12 7v6"), SvgPart("M9 10h6"))

    /** O `BookmarkMinus` do lucide: tirar o artefato de Salvos. */
    val bookmarkMinus = bookmark + listOf(SvgPart("M9 10h6"))

    /**
     * O círculo com ponto (`OpenMark` do web): Em aberto nas tarefas e Aguardando revisão nas threads, no glifo, nas abas e nas
     * paradas do gesto. Círculo de raio 9 com um ponto cheio de raio 2,4 no centro, na grade de 24.
     */
    val openMark = listOf(SvgPart(svgCircle(12f, 12f, 9f)), SvgPart(svgCircle(12f, 12f, 2.4f), fill = true))

    /** O `Repeat` do lucide: a marca fixa "Rotina". */
    val repeat =
        listOf(
            SvgPart("m17 2 4 4-4 4"),
            SvgPart("M3 11v-1a4 4 0 0 1 4-4h14"),
            SvgPart("m7 22-4-4 4-4"),
            SvgPart("M21 13v1a4 4 0 0 1-4 4H3"),
        )

    /** O `CircleX` do lucide: "Cancelar rotina". */
    val circleX = listOf(SvgPart(svgCircle(12f, 12f, 9f)), SvgPart("m15 9-6 6"), SvgPart("m9 9 6 6"))

    /** O `Hash` do lucide: marca a lista de uma tag no menu da seção. */
    val hash =
        listOf(
            SvgPart("M4 9h16"),
            SvgPart("M4 15h16"),
            SvgPart("M10 3 8 21"),
            SvgPart("M16 3l-2 18"),
        )

    /** O `ListChecks` do lucide: o ícone do estado vazio da lista de tarefas. */
    val listChecks =
        listOf(
            SvgPart("M13 5h8"),
            SvgPart("M13 12h8"),
            SvgPart("M13 19h8"),
            SvgPart("m3 17 2 2 4-4"),
            SvgPart("m3 7 2 2 4-4"),
        )

    /** O robô de linha que assina a tarefa de agente (lucide `Bot`). */
    val bot =
        listOf(
            SvgPart("M12 8V4H8"),
            SvgPart(svgRect(4f, 8f, 16f, 12f, 2f)),
            SvgPart("M2 14h2"),
            SvgPart("M20 14h2"),
            SvgPart("M15 13v2"),
            SvgPart("M9 13v2"),
        )

    /** O desenho de cada tipo de tarefa, o do quadro Tipos do canvas (traço 2). */
    fun taskKind(code: String): List<SvgPart> =
        when (code) {
            "common" ->
                listOf(
                    SvgPart("M8 2v4"),
                    SvgPart("M16 2v4"),
                    SvgPart(svgRect(3f, 4f, 18f, 18f, 2f)),
                    SvgPart("M3 10h18"),
                    SvgPart("m9 16 2 2 4-4"),
                )
            "meal" ->
                // "Prato": garfo, prato e faca.
                listOf(
                    SvgPart("M2.5 4.5V8a1.5 1.5 0 0 0 3 0V4.5"),
                    SvgPart("M4 9.5v10"),
                    SvgPart(svgCircle(12f, 12f, 4f)),
                    SvgPart("M21 19.5v-15c-1.5 1-2.25 3.2-2.25 5.5v3H21"),
                )
            // "Lua e estrela".
            "sleep" ->
                listOf(
                    SvgPart("M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5a7.1 7.1 0 0 0 10 10z"),
                    SvgPart("M18.5 2.5v5"),
                    SvgPart("M16 5h5"),
                )
            // "Barra": o barbell.
            "training" ->
                listOf(
                    SvgPart("M6.5 6v12"),
                    SvgPart("M17.5 6v12"),
                    SvgPart("M3.5 9v6"),
                    SvgPart("M20.5 9v6"),
                    SvgPart("M6.5 12h11"),
                )
            "request" -> messageSquare
            "chat" ->
                listOf(
                    SvgPart("M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"),
                    SvgPart("M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"),
                )
            "save_content" -> listOf(SvgPart("m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"))
            "save_content_with_transcription" ->
                listOf(
                    SvgPart(svgRect(2f, 5f, 20f, 14f, 2f)),
                    SvgPart("M7 15h4"),
                    SvgPart("M15 15h2"),
                    SvgPart("M7 11h2"),
                    SvgPart("M13 11h4"),
                )
            "search_request" -> search
            "build_request" -> wrench
            "inquiry_request" ->
                listOf(
                    SvgPart(svgCircle(12f, 12f, 10f)),
                    SvgPart("M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"),
                    SvgPart("M12 17h.01"),
                )
            "review_request" ->
                listOf(
                    SvgPart("M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"),
                    SvgPart(svgCircle(12f, 12f, 3f)),
                )
            "cron", "cron_run" ->
                listOf(
                    SvgPart(svgLine(10f, 2f, 14f, 2f)),
                    SvgPart(svgLine(12f, 14f, 15f, 11f)),
                    SvgPart(svgCircle(12f, 14f, 8f)),
                )
            // "Foguete": a execução do deploy.
            "deploy" ->
                listOf(
                    SvgPart("M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"),
                    SvgPart("m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"),
                    SvgPart("M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"),
                    SvgPart("M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"),
                )
            "step" -> listOf(SvgPart("m15 10 5 5-5 5"), SvgPart("M4 4v7a4 4 0 0 0 4 4h12"))
            else -> error("Tipo sem ícone: $code")
        }
}
