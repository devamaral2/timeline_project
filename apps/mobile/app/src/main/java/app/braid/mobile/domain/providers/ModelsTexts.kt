package app.braid.mobile.domain.providers

/**
 * Os textos da página "Modelos e agentes", os do `lib/models-and-agents/texts.ts` do web; o `ModelsFixturesTest` confere um
 * por um. O do visitante só leitura fica de fora: o app não o tem (ADR 0027).
 */
object ModelsTexts {
    const val SECTION = "Configurações"
    const val TITLE = "Modelos e agentes"
    const val INTRO = "O que você já usa já aparece ligado."
    const val SETTINGS_HINT = "Modelos de IA, chaves e agentes"
    const val NAVIGATION = "Navegação de modelos e agentes"
    const val BACK = "Voltar"

    const val LOADING = "Carregando..."
    const val LOAD_FAILED = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"
    const val SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para continuar."
    const val SIGN_IN_AGAIN = "Entrar de novo"
    const val NOT_READY =
        "O vault não está pronto neste servidor. Não é possível salvar chaves agora; fale com quem cuida da instalação."
    const val EMPTY_CATALOG = "O catálogo de serviços ainda não foi publicado neste servidor. Tente de novo em instantes."

    const val IN_USE = "Em uso agora"
    const val CHANGE = "Trocar"
    const val CHANGE_MODEL = "Trocar o modelo em uso"
    const val CHANGING = "Salvando..."
    const val FREE_MODEL = "Modelo grátis"
    const val NO_MODEL = "Nenhum modelo escolhido"
    const val NO_MODEL_DETAIL = "Escolha o padrão para os próximos pedidos."
    const val BY_APP = "Pelo app"
    const val FREE_SPENT_TEXT = "Ligue um serviço abaixo para continuar."
    const val RETIRED_TEXT = "Troque o modelo."
    const val MODEL_FAILED = "Não foi possível salvar o modelo padrão. Confira a internet e tente de novo."

    const val AGENTS = "Agentes"
    const val ONLY_ROUTER = "Só o roteador"
    const val AGENTS_LOADING = "Carregando..."
    const val AGENTS_FAILED = "Não deu para carregar os agentes."

    const val CONNECTED = "Ligados"
    const val TO_CONNECT = "Para ligar"
    const val SHOW_ALL = "Ver todos os serviços"

    const val REFUSED = "Chave recusada"
    const val KEY_SAVED = "Chave salva"
    const val PLAN_BADGE = "Plano Go"
    const val CHECKING_BADGE = "Conferindo a chave..."
    const val NO_ANSWER_BADGE = "Sem resposta do serviço"
    const val KEY_WAY = "Chave de API"

    const val LOCAL_WAY = "Claude (local)"
    const val LOCAL_CONNECTED = "No seu computador, conectado agora"
    const val READY = "Pronto"
    const val PLAN_WAY = "Plano OpenCode Go"
    const val PLAN_EMPTY = "Cole a chave da assinatura"
    const val KEY_EMPTY = "Você paga pelo uso"
    const val REJECTED = "Recusada pelo serviço. Cole outra."
    const val NEW_REJECTED = "A chave nova foi recusada. A anterior continua valendo."
    const val CHECKING = "Conferindo a chave..."
    const val NO_ANSWER = "O serviço não respondeu. Cole a chave de novo."
    const val NO_ANSWER_NEW = "O serviço não respondeu à chave nova. A anterior continua valendo."

    const val PASTE = "Colar"
    const val REPLACE = "Trocar"
    const val PLAN_OF = "do plano OpenCode Go"
    const val PLAN_ACTION_OF = "do OpenCode Go"
    const val KEY_PLACEHOLDER = "Cole a chave aqui"
    const val PLAN_HELP = "A chave que veio com a sua assinatura."
    const val CONNECT = "Ligar"
    const val CONNECTING = "Ligando..."
    const val CONFIRMING = "Conferindo..."
    const val CANCEL = "Cancelar"
    const val CLOSE = "Fechar"
    const val REFUSED_NEXT = "O serviço recusou esta chave. Cole outra."
    const val REFUSED_KEEPING_NEXT = "O serviço recusou a chave nova. A anterior continua valendo."
    const val NO_ANSWER_NEXT = "O serviço não respondeu. Cole a chave de novo para tentar outra vez."
    const val SAVE_FAILED = "Não foi possível salvar a chave. Confira a internet e tente de novo."
    const val INVALID_KEY = "A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos."
    const val NOT_READY_SAVE = "O vault não está pronto neste servidor. Nada foi gravado."

    const val REMOVE = "Remover"
    const val REMOVE_WARNING = "Os próximos pedidos não usam mais esta chave."
    const val CONFIRM_REMOVE = "Remover a chave"
    const val REMOVING = "Removendo..."
    const val REMOVE_FAILED = "Não foi possível remover a chave. Ela continua salva: tente de novo."

    const val RESULTS = "Resultados"
    const val SEARCH = "Buscar serviço"
    const val CLEAR_SEARCH = "Limpar a busca"
    const val NO_RESULTS = "Nenhum serviço com esse nome."

    fun freeLeft(
        remaining: Int,
        limit: Int,
    ): String = "${if (remaining == 1) "Resta" else "Restam"} $remaining de $limit pedidos grátis."

    fun freeSpent(limit: Int): String = "Os seus $limit pedidos grátis acabaram"

    fun noKeyTitle(model: String): String = "$model está sem chave"

    fun noKeyText(of: String): String = "Ligue de novo a chave $of ou troque o modelo."

    fun retiredTitle(model: String): String = "$model não está mais disponível"

    fun modelSaved(
        model: String,
        service: String,
    ): String = "Modelo padrão salvo: $model ($service)."

    fun agentsLabel(summary: String): String = "Agentes, $summary"

    fun andMore(
        name: String,
        more: Int,
    ): String = "$name e mais $more"

    fun planEndsWith(lastFour: String): String = "Chave termina em $lastFour"

    fun keyEndsWith(lastFour: String): String = "Termina em $lastFour"

    fun checkingNew(current: String): String = "$current. Conferindo a chave nova..."

    fun keyAction(
        verb: String,
        of: String,
    ): String = "$verb a chave $of"

    fun keyField(of: String): String = "Chave $of"

    fun keyHelp(who: String): String = "Um código que $who dá para você usar o serviço e pagar pelo uso."

    fun rateLimited(wait: String): String = "Você salvou chaves demais em pouco tempo. Espere $wait e tente de novo."

    fun linked(service: String): String = "$service ligada."

    fun refusedNews(service: String): String = "$service: chave recusada."

    fun noAnswerNews(service: String): String = "$service: o serviço não respondeu."

    fun removeLabel(of: String): String = "Remover a chave $of"

    fun removeQuestion(of: String): String = "Remover a chave $of?"

    fun removed(of: String): String = "Chave $of removida."
}
