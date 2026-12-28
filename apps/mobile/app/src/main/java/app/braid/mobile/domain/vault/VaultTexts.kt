package app.braid.mobile.domain.vault

/** Os textos da tela "Vault", os mesmos do `lib/vault/texts.ts` do web; o `VaultContractTest` confere um por um. */
object VaultTexts {
    const val EYEBROW = "Chaves"
    const val TITLE = "Vault"
    const val SETTINGS_HINT = "As chaves que você salvou"
    const val INTRO =
        "As chaves que você salvou, guardadas cifradas. Só o agente as usa, nas suas execuções. " +
            "Aqui você confere se funcionam e remove as que não quer mais. " +
            "Para salvar ou trocar, vá a Provedores; a do Composio e as dos outros provedores, a Conexões."

    const val LOADING = "Carregando chaves…"
    const val EMPTY = "Você ainda não salvou nenhuma chave."
    const val LIST_FAILURE = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"
    const val SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para ver as suas chaves."
    const val SIGN_IN_AGAIN = "Entrar de novo"
    const val KEYS_TITLE = "Chaves salvas"
    const val OPEN_PROVIDERS = "Abrir Provedores"
    const val OPEN_CONNECTIONS = "Abrir Conexões"

    /** Onde se salva a chave: a do Composio e as dos outros provedores, em Conexões; as demais, em Provedores. */
    const val PROVIDERS_PLACE = "Provedores"
    const val CONNECTIONS_PLACE = "Conexões"
    const val LAST_FOUR_HIDDEN = "chave curta (final não mostrado)"
    const val SWAP_KEEPING_PREVIOUS = "A chave anterior continua valendo até a nova ser aceita."
    const val CANDIDATE_REJECTED_KEEPING_PREVIOUS = "A chave nova foi recusada. A chave anterior continua valendo."

    fun currentRejected(place: String): String =
        "O serviço passou a recusar esta chave. Salve outra em $place para continuar usando o serviço."

    fun candidateRejected(place: String): String = "O serviço recusou esta chave. Salve outra em $place."

    fun checkFailed(place: String): String = "O serviço não respondeu. Salve a chave de novo em $place."

    fun checkFailedKeepingPrevious(place: String): String =
        "O serviço não respondeu à chave nova. A chave anterior continua valendo; salve de novo em $place."

    fun lastFour(lastFour: String): String = "termina em $lastFour"

    fun currentLine(status: String): String = "Em uso: $status"

    fun candidateLine(
        lastFour: String?,
        status: String,
    ): String = "Nova chave: ${lastFour ?: "final não mostrado"} · $status"
}
