package app.braid.mobile.domain.vault

/** Os textos da tela "Vault", os mesmos do `lib/vault/texts.ts` do web; o `VaultContractTest` confere um por um. */
object VaultTexts {
    const val EYEBROW = "Chaves"
    const val TITLE = "Vault"
    const val SETTINGS_HINT = "Suas chaves de IA e serviços, guardadas cifradas"
    const val INTRO =
        "Guarde aqui as suas chaves de IA e de serviços. Elas ficam cifradas e só o agente usa, nas suas execuções. " +
            "Depois de salva, a chave nunca aparece de novo: você vê só os 4 últimos caracteres e se ela funciona. " +
            "Ao trocar uma chave, a anterior continua valendo até a nova ser aceita."

    const val LOADING = "Carregando chaves…"
    const val EMPTY = "Você ainda não salvou nenhuma chave. Escolha um serviço abaixo para começar."
    const val LIST_FAILURE = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"
    const val SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para ver as suas chaves."
    const val SIGN_IN_AGAIN = "Entrar de novo"
    const val NOT_READY =
        "O vault não está pronto neste servidor. Não é possível salvar chaves agora; fale com quem cuida da instalação."
    const val NOT_READY_SAVE = "O vault não está pronto neste servidor. Nada foi gravado."

    const val SERVICES_TITLE = "Serviços"
    const val NO_KEY_SAVED = "Nenhuma chave salva."
    const val LAST_FOUR_HIDDEN = "chave curta (final não mostrado)"
    const val SWAP_KEEPING_PREVIOUS = "A chave anterior continua valendo até a nova ser aceita."
    const val CANDIDATE_REJECTED_KEEPING_PREVIOUS = "A chave nova foi recusada. A chave anterior continua valendo."
    const val CURRENT_REJECTED = "O serviço passou a recusar esta chave. Salve outra para continuar usando o serviço."
    const val CANDIDATE_REJECTED = "O serviço recusou esta chave. Salve outra para tentar de novo."
    const val CHECK_FAILED = "O serviço não respondeu. Salve a chave de novo para tentar outra vez."
    const val CHECK_FAILED_KEEPING_PREVIOUS =
        "O serviço não respondeu à chave nova. A chave anterior continua valendo; salve de novo para tentar outra vez."

    const val KEY_PLACEHOLDER = "Cole a chave aqui"
    const val SAVE = "Salvar"
    const val REPLACE = "Trocar"
    const val SAVING = "Salvando…"
    const val SAVE_FAILURE = "Não foi possível salvar a chave. Confira a internet e tente de novo."
    const val INVALID_KEY = "A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos."

    const val DELETE = "Apagar"
    const val DELETE_NOW = "Apagar agora"
    const val DELETING = "Apagando…"
    const val DELETE_FAILURE = "Não foi possível apagar a chave. Ela continua salva: tente de novo."
    const val CANCEL = "Cancelar"

    fun lastFour(lastFour: String): String = "termina em $lastFour"

    fun currentLine(status: String): String = "Em uso: $status"

    fun candidateLine(
        lastFour: String?,
        status: String,
    ): String = "Nova chave: ${lastFour ?: "final não mostrado"} · $status"

    fun formLabel(service: String): String = "Salvar chave de $service"

    fun keyField(service: String): String = "Nova chave de $service"

    fun keyRequired(service: String): String = "Digite a chave de $service."

    fun saveLabel(
        service: String,
        hasKey: Boolean,
    ): String = "${if (hasKey) "Trocar" else "Salvar"} chave de $service"

    fun rateLimited(wait: String): String = "Você salvou chaves demais em pouco tempo. Espere $wait e tente de novo."

    fun savedAnnouncement(
        service: String,
        replacing: Boolean,
    ): String =
        if (replacing) {
            "Nova chave de $service salva. Conferindo… A anterior continua valendo até ser aceita."
        } else {
            "Chave de $service salva. Conferindo…"
        }

    fun deleteLabel(service: String): String = "Apagar chave de $service"

    fun deleteConfirmation(service: String): String =
        "Apagar a chave de $service? O serviço deixa de ser usado nas próximas execuções. Não dá para desfazer."

    fun deleted(service: String): String = "Chave de $service apagada"
}
