package app.braid.mobile.domain.externalrepositories

/** Os textos da tela "Repositórios", os mesmos do `lib/external-repositories/texts.ts` do web; o `RepositoriesContractTest` confere. */
object RepositoryTexts {
    const val EYEBROW = "Agente"
    const val TITLE = "Repositórios"
    const val SETTINGS_HINT = "Onde o agente trabalha sozinho no GitHub"
    const val INTRO =
        "Nos repositórios escolhidos, o agente cria branch agente/…, faz commit nela, abre e atualiza o PR dela e cria e " +
            "comenta issue e PR sem perguntar. Merge, apagar e escrever na branch principal ele só faz com o seu sim, a cada " +
            "vez ou pelo que você sempre permitiu."
    const val ADVICE =
        "Recomendado: salve um token do GitHub restrito a estes repositórios e proteja a branch principal deles no GitHub. " +
            "O CI pode rodar o código da branch do agente com os segredos do repositório, e as regras daqui não substituem as " +
            "do GitHub."
    const val OPEN_PROVIDERS = "Abrir Provedores"

    const val FIELD = "Repositório do GitHub"
    const val PLACEHOLDER = "dono/nome"
    const val ADD = "Adicionar"
    const val ADDING = "Adicionando…"
    const val INVALID = "Escreva como dono/nome, por exemplo ana/app."
    const val ADD_FAILED = "Não foi possível escolher o repositório. Tente de novo."

    const val PUBLIC_WARNING = "O repositório é público: o agente poderá publicar nele sem perguntar."
    const val UNKNOWN_WARNING =
        "Não deu para conferir se o repositório é público. Se for, o agente poderá publicar nele sem perguntar."
    const val CONFIRM = "Escolher mesmo assim"
    const val CANCEL = "Cancelar"

    const val LIST_TITLE = "Repositórios escolhidos"
    const val EMPTY = "Nenhum repositório escolhido."
    const val PUBLIC_ROW = "Público: o agente pode publicar nele sem perguntar."
    const val UNKNOWN_ROW = "Não deu para conferir se é público."
    const val REMOVE = "Remover"

    const val PERMISSIONS_TITLE = "Sempre permitidas"
    const val PERMISSIONS_INTRO =
        "O que você marcou com “Sempre permitir neste repositório”. Cada linha libera só aquela ação naquele repositório, e " +
            "tirar o repositório da lista de escolhidos não apaga estas."
    const val PERMISSIONS_EMPTY =
        "Nada sempre permitido. O cartão de um pedido tem o botão “Sempre permitir neste repositório”."
    const val PUBLIC_PERMISSION = "Repositório público: o agente pode fazer isto nele sem perguntar."
    const val STILL_CHOSEN = "O repositório também está escolhido: remover esta linha não faz o agente voltar a perguntar."

    const val LOADING = "Carregando repositórios…"
    const val LIST_FAILURE = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"
    const val SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para ver os repositórios."
    const val SIGN_IN_AGAIN = "Entrar de novo"

    fun confirmTitle(repository: String): String = "Escolher $repository?"

    fun removeLabel(repository: String): String = "Remover $repository"

    fun removeFailed(repository: String): String = "Não foi possível remover $repository. Tente de novo."

    fun added(repository: String): String = "$repository escolhido."

    fun removed(repository: String): String = "$repository removido."

    fun since(date: String): String = "desde $date"

    fun removePermissionLabel(
        action: String,
        repository: String,
    ): String = "Remover $action em $repository"

    fun removePermissionFailed(
        action: String,
        repository: String,
    ): String = "Não foi possível remover “$action” em $repository. Tente de novo."

    fun permissionRemoved(
        action: String,
        repository: String,
    ): String = "Permissão removida: o agente volta a perguntar antes de “$action” em $repository."

    fun permissionRemovedStillChosen(
        action: String,
        repository: String,
    ): String = "Permissão removida: “$action” em $repository continua liberada pelo repositório escolhido."
}
