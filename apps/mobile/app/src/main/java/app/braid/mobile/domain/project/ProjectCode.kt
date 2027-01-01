package app.braid.mobile.domain.project

import app.braid.mobile.domain.machinefolders.webTrim

/*
 * As regras do código do projeto (ADR 0103), as de `lib/projects/project-code.ts` do web, conferidas pelas fixtures
 * `projects-rules`. O código é o repositório do GitHub e as pastas de computadores; ligá-lo não libera nada ao agente.
 */

/** Onde a pessoa diz que está o código do projeto novo, na ordem da tela. */
enum class CodePlace(
    val label: String,
) {
    Github(ProjectsTexts.CODE_GITHUB),
    Folder(ProjectsTexts.CODE_FOLDER),
    None(ProjectsTexts.CODE_NONE),
}

/** A origem do código numa linha: o repositório e os computadores em que o projeto tem uma pasta. */
fun projectCodeText(
    repository: String?,
    computers: List<ProjectComputer>,
): String =
    (listOfNotNull(repository) + computers.map { ProjectsTexts.folderOn(it.name) }).joinToString(" · ").ifEmpty { ProjectsTexts.NO_CODE }

/** A primeira linha escrita da descrição, para a lista; vazia sem descrição. */
fun projectSummaryLine(description: String): String =
    description
        .split("\n")
        .map { it.webTrim() }
        .firstOrNull { it.isNotEmpty() }
        .orEmpty()

fun githubPage(repository: String): String = "https://github.com/$repository"
