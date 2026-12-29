package app.braid.mobile.domain.externalrepositories

/**
 * Os textos do que o agente faz no GitHub sem perguntar (ADR 0095): a chave nos detalhes do projeto e a lista em "Projetos". São
 * os de `lib/external-repositories/texts.ts` do web; o `RepositoriesContractTest` os confere um por um.
 */
object RepositoryTexts {
    const val AUTONOMOUS = "O agente trabalha sozinho neste repositório"
    const val INTRO =
        "Ligado, o agente cria branch agente/…, faz commit nela, abre e atualiza o PR dela e cria e comenta issue e PR sem " +
            "perguntar. Merge, apagar e escrever na branch principal ele só faz com o seu sim, a cada vez ou pelo que você sempre " +
            "permitiu."
    const val ADVICE =
        "Recomendado: salve um token do GitHub restrito aos seus repositórios e proteja a branch principal no GitHub. O CI pode " +
            "rodar o código da branch do agente com os segredos do repositório, e as regras daqui não substituem as do GitHub."
    const val OPEN_PROVIDERS = "Abrir Provedores"
    const val AUTONOMY_FAILED = "Não foi possível mudar isto. Tente de novo."
    const val AUTONOMY_UNKNOWN = "Não foi possível conferir se o agente trabalha sozinho neste repositório."
    const val BUSY = "Salvando…"

    const val PUBLIC_WARNING = "O repositório é público: o agente poderá publicar nele sem perguntar."
    const val UNKNOWN_WARNING =
        "Não deu para conferir se o repositório é público. Se for, o agente poderá publicar nele sem perguntar."
    const val CONFIRM = "Deixar mesmo assim"
    const val CANCEL = "Cancelar"

    const val PERMISSIONS_TITLE = "O que o agente faz no GitHub sem perguntar"
    const val PERMISSIONS_INTRO =
        "Remova uma linha para o agente voltar a perguntar. Tirar o repositório de um projeto também tira a permissão de " +
            "trabalhar sozinho nele."
    const val PERMISSIONS_FAILED = "Não foi possível carregar as permissões do agente no GitHub."
    const val CHOSEN_ACTION = "Trabalha sozinho"
    const val PUBLIC_ROW = "Repositório público: o agente pode publicar nele sem perguntar."
    const val UNKNOWN_ROW = "Não deu para conferir se é público."
    const val STILL_CHOSEN =
        "O agente também trabalha sozinho neste repositório: remover só esta linha não o faz voltar a perguntar."
    const val REMOVE = "Remover"

    fun confirmTitle(repository: String): String = "Deixar o agente trabalhar sozinho em $repository?"

    fun since(date: String): String = "desde $date"

    fun removeLabel(
        action: String,
        repository: String,
    ): String = "Remover $action em $repository"

    fun removeFailed(
        action: String,
        repository: String,
    ): String = "Não foi possível remover “$action” em $repository. Tente de novo."

    fun removed(
        action: String,
        repository: String,
    ): String = "Permissão removida: “$action” em $repository."
}
