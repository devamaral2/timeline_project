package app.braid.mobile.domain.providers

/** Os textos da tela "Provedores", os mesmos do `lib/providers/texts.ts` do web; o `ProvidersContractTest` confere um por um. */
object ProvidersTexts {
    const val EYEBROW = "Modelos"
    const val TITLE = "Provedores"
    const val SETTINGS_HINT = "Modelos de IA, chaves e o modelo padrão"
    const val INTRO =
        "Ligue os provedores de IA com a sua chave e escolha o modelo padrão. A chave fica cifrada no Vault e só o agente " +
            "usa, nas suas execuções. O roteador só aceita o OpenRouter; sem escolha, vale o modelo do app."

    const val LOADING = "Carregando provedores…"
    const val EMPTY = "Nenhum provedor disponível neste servidor."
    const val EMPTY_CATALOG = "O catálogo de provedores ainda não foi publicado neste servidor. Tente de novo em instantes."
    const val LIST_FAILURE = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"
    const val SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para ver os seus provedores."
    const val SIGN_IN_AGAIN = "Entrar de novo"
    const val NOT_READY =
        "O vault não está pronto neste servidor. Não é possível salvar chaves agora; fale com quem cuida da instalação."
    const val NOT_READY_SAVE = "O vault não está pronto neste servidor. Nada foi gravado."

    const val SEARCH_LABEL = "Buscar provedor"
    const val SEARCH_PLACEHOLDER = "Nome do provedor ou do modelo"

    const val PROVIDERS_TITLE = "Provedores"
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

    const val DEFAULT_TITLE = "Modelo padrão"
    const val DEFAULT_INTRO =
        "Vale para tudo o que o app faz em seu nome: chat, tarefas agendadas, títulos, resumos e transcrições."
    const val DEFAULT_SELECT_LABEL = "Escolher o modelo padrão"
    const val DEFAULT_SELECT_PLACEHOLDER = "Escolha um modelo"
    const val DEFAULT_NO_MODELS = "Ligue um provedor para escolher o modelo padrão."
    const val DEFAULT_CHOICE_REQUIRED = "Escolha um modelo para o padrão."
    const val DEFAULT_UNSET = "Nenhum modelo padrão escolhido. Ligue um provedor abaixo ou escolha um modelo para começar."
    const val DEFAULT_BADGE_UNSET = "Sem padrão"
    const val DEFAULT_BADGE_READY = "Em uso"
    const val DEFAULT_BADGE_MISSING_KEY = "Sem chave"
    const val DEFAULT_BADGE_RETIRED = "Aposentado"
    const val EFFORT_LABEL = "Esforço"
    const val DEFAULT_SAVE = "Salvar modelo padrão"
    const val SAVING_DEFAULT = "Salvando…"
    const val DEFAULT_SAVE_FAILURE = "Não foi possível salvar o modelo padrão. Confira a internet e tente de novo."
    const val DEFAULT_SAVE_KEY_MISSING =
        "A chave do provedor escolhido não está mais disponível. Salve a chave de novo ou escolha outro modelo."
    const val DEFAULT_SAVE_KEY_REFUSED = "O provedor recusou a chave. Salve outra ou escolha outro modelo."
    const val DEFAULT_SAVE_MODEL_RETIRED = "Esse modelo não está mais disponível. Escolha outro modelo padrão."
    const val DEFAULT_SAVE_INVALID_EFFORT = "Esse modelo não aceita o esforço escolhido. Escolha outro esforço."

    const val ROUTER_TITLE = "Roteador"
    const val ROUTER_INTRO =
        "O roteador decide o destino das suas mensagens. Só o OpenRouter pode atender, com privacidade em cada pedido."
    const val ROUTER_SELECT_LABEL = "Modelo do roteador"
    const val ROUTER_SELECT_PLACEHOLDER = "Escolha um modelo do OpenRouter"
    const val ROUTER_NO_MODELS = "Ligue o OpenRouter para escolher um modelo para o roteador."
    const val ROUTER_CHOICE_REQUIRED = "Escolha um modelo para o roteador."
    const val ROUTER_APP = "Usando o modelo do app."
    const val ROUTER_BADGE_APP = "Modelo do app"
    const val ROUTER_BADGE_READY = "Em uso"
    const val ROUTER_BADGE_MISSING_KEY = "Sem chave"
    const val ROUTER_BADGE_REFUSED = "Chave recusada"
    const val ROUTER_BADGE_RETIRED = "Aposentado"
    const val ROUTER_SAVE = "Salvar modelo do roteador"
    const val SAVING_ROUTER = "Salvando…"
    const val ROUTER_USE_APP = "Usar o modelo do app"
    const val ROUTER_CLEARED = "Roteador usando o modelo do app."
    const val ROUTER_SAVE_FAILURE = "Não foi possível salvar o modelo do roteador. Confira a internet e tente de novo."
    const val ROUTER_CLEAR_FAILURE = "Não foi possível voltar ao modelo do app. Confira a internet e tente de novo."
    const val ROUTER_SAVE_KEY_MISSING = "A chave do OpenRouter não está mais disponível. Salve-a de novo ou use o modelo do app."
    const val ROUTER_SAVE_KEY_REFUSED = "O OpenRouter recusou a chave. Salve outra ou use o modelo do app."
    const val ROUTER_SAVE_MODEL_RETIRED = "Esse modelo não está mais disponível no OpenRouter. Escolha outro."
    const val ROUTER_SAVE_PRIVACY_UNSUPPORTED =
        "Esse provedor não garante a privacidade a cada pedido. Para o roteador, escolha um modelo do OpenRouter."

    fun noResults(query: String): String = "Nenhum provedor encontrado para “$query”."

    fun lastFour(lastFour: String): String = "termina em $lastFour"

    fun currentLine(status: String): String = "Em uso: $status"

    fun candidateLine(
        lastFour: String?,
        status: String,
    ): String = "Nova chave: ${lastFour ?: "final não mostrado"} · $status"

    fun formLabel(provider: String): String = "Salvar chave de $provider"

    fun keyField(provider: String): String = "Nova chave de $provider"

    fun keyRequired(provider: String): String = "Digite a chave de $provider."

    fun saveLabel(
        provider: String,
        hasKey: Boolean,
    ): String = "${if (hasKey) "Trocar" else "Salvar"} chave de $provider"

    fun rateLimited(wait: String): String = "Você salvou chaves demais em pouco tempo. Espere $wait e tente de novo."

    fun savedAnnouncement(
        provider: String,
        replacing: Boolean,
    ): String =
        if (replacing) {
            "Nova chave de $provider salva. Conferindo… A anterior continua valendo até ser aceita."
        } else {
            "Chave de $provider salva. Conferindo…"
        }

    fun deleteLabel(provider: String): String = "Apagar chave de $provider"

    fun deleteConfirmation(provider: String): String =
        "Apagar a chave de $provider? O serviço deixa de ser usado nas próximas execuções. Não dá para desfazer."

    fun deleted(provider: String): String = "Chave de $provider apagada"

    fun defaultReady(
        model: String,
        provider: String,
        effort: String?,
    ): String = if (effort != null) "Em uso: $model ($provider) · esforço ${effort.lowercase()}" else "Em uso: $model ($provider)"

    fun defaultMissingKey(
        model: String,
        provider: String,
    ): String =
        "Falta a chave do provedor $provider para o modelo $model. " +
            "Salve a chave dele abaixo ou escolha outro modelo padrão."

    fun defaultRetired(
        model: String,
        provider: String,
    ): String = "O modelo $model ($provider) não está mais disponível. Escolha outro modelo padrão abaixo."

    fun defaultSaved(
        model: String,
        provider: String,
    ): String = "Modelo padrão salvo: $model ($provider)."

    fun routerReady(
        model: String,
        provider: String,
    ): String = "Usando: $model ($provider)."

    fun routerMissingKey(provider: String): String =
        "Falta a chave do $provider para o modelo do roteador. Salve a chave dele abaixo ou escolha “Usar o modelo do app”."

    fun routerRefused(provider: String): String =
        "O $provider recusou a sua chave para o modelo do roteador. Salve outra abaixo ou escolha “Usar o modelo do app”."

    fun routerRetired(
        model: String,
        provider: String,
    ): String =
        "O modelo $model ($provider) não está mais disponível para o roteador. " +
            "Escolha outro do OpenRouter abaixo ou use o modelo do app."

    fun routerSaved(model: String): String = "Modelo do roteador salvo: $model."
}
