package app.braid.mobile.domain.machinefolders

import app.braid.mobile.domain.machines.Machine

/*
 * As regras da escolha da pasta do computador, as de `lib/machines/folders.ts` do web, conferidas pelas fixtures `machine-folders-*`.
 * O caminho é relativo à pasta pessoal do computador, com `""` para ela mesma.
 */

/** O tamanho máximo do nome do projeto, em caracteres (pontos de código, não unidades UTF-16). */
const val MAX_PROJECT_NAME = 60

/** Há quanto tempo, no máximo, a API espera o computador (`MACHINE_FOLDERS_WAIT_SECONDS` do contrato). */
const val MACHINE_FOLDERS_WAIT_SECONDS = 15

private const val NOT_FOUND = 404

/** O `String.trim()` do JS: o espaço do Unicode e o `\uFEFF`, nem mais nem menos que ele. */
fun String.webTrim(): String = trim { it in '\t'..'\r' || Character.isSpaceChar(it) || it == '\uFEFF' }

fun folderInside(
    path: String,
    name: String,
): String = if (path.isEmpty()) name else "$path/$name"

/** A pasta de cima: `""` (a pasta pessoal) para quem já está nela ou numa pasta direta dela. */
fun folderParent(path: String): String = path.substringBeforeLast('/', "")

data class FolderCrumb(
    val name: String,
    val path: String,
)

/** A trilha até a pasta, da pasta pessoal até ela. */
fun folderCrumbs(path: String): List<FolderCrumb> {
    val names = if (path.isEmpty()) emptyList() else path.split("/")
    return listOf(FolderCrumb(FolderTexts.HOME, "")) +
        names.mapIndexed { index, name -> FolderCrumb(name, names.take(index + 1).joinToString("/")) }
}

/** O nome sugerido para o projeto: o da pasta, cortado no limite do nome de projeto, sem partir um emoji. */
fun suggestedProjectName(path: String): String {
    val last = path.substringAfterLast('/').webTrim()
    val cut =
        if (last.codePointCount(0, last.length) >
            MAX_PROJECT_NAME
        ) {
            last.substring(0, last.offsetByCodePoints(0, MAX_PROJECT_NAME))
        } else {
            last
        }
    return cut.webTrim()
}

fun projectNameValid(name: String): Boolean {
    val trimmed = name.webTrim()
    return trimmed.codePointCount(0, trimmed.length) in 1..MAX_PROJECT_NAME
}

/** O computador em que a tela começa: o primeiro ligado, na ordem da API; nulo sem nenhum. */
fun firstOnline(machines: List<Machine>): Machine? = machines.firstOrNull { it.online }

/** A linha de baixo de uma pasta: se é um repositório git e o projeto que ela já é. */
fun folderFacts(folder: MachineFolder): String =
    listOfNotNull(
        FolderTexts.REPOSITORY.takeIf { folder.repository },
        folder.project?.let { FolderTexts.linked(it.name) },
    ).joinToString(" · ")

/** O que a API ou o computador recusou, em palavras da pessoa; o que não é recusa (a internet que caiu) é o texto geral. */
fun folderFailureText(error: Throwable): String {
    if (error !is FolderRefusedException) return FolderTexts.FAILED
    if (error.status == NOT_FOUND) return FolderTexts.GONE
    return error.code?.let { FolderTexts.ERROR_MESSAGES[it] } ?: FolderTexts.FAILED
}

/** O projeto de mesmo nome já tem outra pasta neste computador: a pessoa decide se troca. */
fun needsReplace(error: Throwable): Boolean = error is FolderRefusedException && error.code == "project_has_folder"
