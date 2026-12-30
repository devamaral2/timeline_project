package app.braid.mobile.domain.machinefolders

/**
 * Os textos da escolha de uma pasta do computador (ADR 0102), os de `lib/machines/folder-texts.ts` do web; o
 * `MachineFoldersContractTest` os confere um por um. [ERROR_MESSAGES] é o `MACHINE_FOLDER_ERROR_MESSAGES` do contrato.
 */
object FolderTexts {
    const val LOADING_MACHINES = "Procurando seus computadores…"
    const val MACHINES_FAILED = "Não foi possível ler os computadores. Confira a internet e tente de novo."
    const val NO_MACHINES =
        "Nenhum computador por aqui. Instale o app Candeia no seu computador e entre com a mesma conta: ele aparece aqui sozinho."
    const val ALL_OFFLINE = "Nenhum computador ligado agora. Abra o app Candeia no computador que tem a pasta."
    const val RETRY = "Tentar de novo"
    const val MACHINES = "Computador"
    const val ONLINE = "Ligado"

    const val FOLDERS = "Pastas"
    const val HOME = "Pasta pessoal"
    const val PATH = "Caminho"
    const val LOADING = "Lendo as pastas…"
    const val EMPTY = "Nenhuma pasta aqui dentro."
    const val REPOSITORY = "Repositório git"

    const val USE = "Usar esta pasta"
    const val USE_HINT = "Entre na pasta do projeto para escolhê-la."
    const val CHOOSE_ANOTHER = "Escolher outra pasta"

    const val REPLACE_HINT =
        "Esse projeto já está ligado a outra pasta neste computador. A outra pasta não é apagada, só deixa de ser a do projeto."
    const val REPLACE = "Trocar a pasta"
    const val REPLACING = "Trocando…"
    const val CANCEL = "Cancelar"
    const val FAILED = "Não foi possível falar com o computador. Tente de novo."
    const val GONE = "Esse computador não está mais na sua lista."

    /** Os `code` das recusas que o contrato conhece, com o texto de cada um. */
    val ERROR_MESSAGES: Map<String, String> =
        mapOf(
            "folder_not_found" to "Essa pasta não está mais no computador.",
            "project_has_folder" to "Esse projeto já está ligado a outra pasta nesse computador.",
            "folder_failed" to "O computador não conseguiu abrir essa pasta.",
            "machine_offline" to "Esse computador está desligado. Abra o app dele e tente de novo.",
            "machine_no_answer" to "O computador não respondeu. Veja se o app Candeia está aberto nele e tente de novo.",
            "folders_busy" to "O computador ainda está respondendo aos pedidos anteriores. Espere um pouco e tente de novo.",
        )

    fun offline(seen: String): String = "Desligado, $seen"

    fun truncated(count: Int): String = "Mostrando as primeiras $count pastas."

    fun linked(project: String): String = "Projeto $project"

    fun enter(folder: String): String = "Entrar em $folder"

    fun already(project: String): String = "Esta pasta já é a do projeto $project neste computador."

    fun shared(project: String): String = "Esta pasta já é a do projeto $project. Dá para usá-la neste também."

    fun chosen(
        path: String,
        machine: String,
    ): String = "$path, no $machine"

    fun replaceTitle(project: String): String = "Trocar a pasta de $project?"
}
