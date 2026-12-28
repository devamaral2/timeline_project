package app.braid.mobile.domain.machinefolders

import app.braid.mobile.domain.project.Project

/*
 * Abrir, de longe, uma pasta do computador da pessoa (ADR 0098): ela navega pelas pastas de um computador ligado e abre
 * uma, que vira um projeto ligado a ela naquele computador. O caminho é sempre relativo à pasta pessoal (`""` é ela mesma).
 * Quem lê o disco é o app do computador; a API só repassa o pedido e espera a resposta (até 15 s).
 */

/** Uma pasta como a leitura a traz. [project] é o projeto ligado a ela naquele computador, nulo sem ligação. */
data class MachineFolder(
    val name: String,
    /** Tem um repositório git. */
    val repository: Boolean,
    val project: Project?,
)

/** A pasta pedida e as que há dentro dela, por nome. */
data class MachineFolders(
    val path: String,
    val repository: Boolean,
    val project: Project?,
    val folders: List<MachineFolder>,
    /** Há mais pastas do que as que vieram. */
    val truncated: Boolean,
)

/** O que abrir devolve: o projeto ligado à pasta, e se ele nasceu agora. */
data class OpenedFolder(
    val project: Project,
    val created: Boolean,
)

interface MachineFoldersRepository {
    /** As pastas dentro de [path] no computador [machineId]. A resposta demora o que o computador demorar. */
    suspend fun folders(
        machineId: String,
        path: String,
    ): MachineFolders

    /**
     * Abre [path] como projeto: o de mesmo [name] é reaproveitado, e o que já tem outra pasta ali só troca com [replace]
     * (sem ele, [FolderRefusedException] com `project_has_folder`).
     */
    suspend fun open(
        machineId: String,
        path: String,
        name: String,
        replace: Boolean,
    ): OpenedFolder
}

/** A sessão acabou e a renovação não a trouxe de volta. */
class FoldersSessionExpiredException(
    cause: Throwable,
) : Exception(cause)

/** A API recusou a chamada: [status] HTTP e o [code] que ela mandou com a recusa, se mandou. */
class FolderRefusedException(
    val status: Int,
    val code: String?,
    cause: Throwable,
) : Exception(cause)
