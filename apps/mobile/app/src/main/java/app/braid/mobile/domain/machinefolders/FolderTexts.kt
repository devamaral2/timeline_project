package app.braid.mobile.domain.machinefolders

/**
 * Os textos da tela "Abrir pasta" (ADR 0102), os de `lib/machines/folder-texts.ts` do web; o `MachineFoldersContractTest` os
 * confere um por um. O visitante só leitura do web não existe no app. [ERROR_MESSAGES] é o `MACHINE_FOLDER_ERROR_MESSAGES` do contrato.
 */
object FolderTexts {
    const val EYEBROW = "Computador"
    const val TITLE = "Abrir pasta"
    const val SETTINGS_HINT = "Uma pasta do seu computador vira um projeto"
    const val INTRO =
        "Escolha uma pasta ou um repositório de um computador seu com o app Candeia aberto. Ela vira um projeto ligado à " +
            "pasta: as conversas com Claude, OpenCode e Codex nela são no app do computador."

    const val LOADING_MACHINES = "Procurando seus computadores…"
    const val MACHINES_FAILED = "Não foi possível ler os computadores. Confira a internet e tente de novo."
    const val NO_MACHINES =
        "Nenhum computador por aqui. Instale o app Candeia no seu computador e entre com a mesma conta: ele aparece aqui sozinho."
    const val ALL_OFFLINE = "Nenhum computador ligado agora. Abra o app Candeia no computador que tem a pasta."
    const val RETRY = "Tentar de novo"
    const val SIGN_IN_AGAIN = "Entrar de novo"
    const val SESSION_EXPIRED = "Sua sessão terminou."
    const val MACHINES = "Computador"
    const val ONLINE = "Ligado"

    const val FOLDERS = "Pastas"
    const val HOME = "Pasta pessoal"
    const val PATH = "Caminho"
    const val LOADING = "Lendo as pastas…"
    const val EMPTY = "Nenhuma pasta aqui dentro."
    const val REPOSITORY = "Repositório git"

    const val OPEN = "Abrir como projeto"
    const val OPENING = "Abrindo…"
    const val OPEN_HINT = "Um projeto com esse nome é reaproveitado; sem ele, um novo é criado."
    const val NAME = "Nome do projeto"
    const val NAME_INVALID = "O nome do projeto tem de 1 a 60 caracteres."
    const val SEE_PROJECT = "Ver o projeto"

    const val REPLACE_WARNING =
        "Esse projeto já está ligado a outra pasta neste computador. A outra pasta não é apagada, só deixa de ser a do projeto."
    const val REPLACE = "Trocar a pasta"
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

    fun already(project: String): String = "Esta pasta já é o projeto $project neste computador."

    fun opened(
        project: String,
        machine: String,
    ): String = "$project está ligado a esta pasta no $machine."

    fun replaceTitle(project: String): String = "Trocar a pasta de $project?"
}
