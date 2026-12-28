package app.braid.mobile.domain.providers

/** Os textos das APIs personalizadas, os do `lib/providers/custom-texts.ts` do web; o `CustomApiContractTest` confere um por um. */
object CustomApiTexts {
    const val SECTION = "APIs personalizadas"
    const val INTRO = "Um serviço que não está na lista, com o endereço, os modelos e a chave que você escreve."
    const val ADD = "Adicionar API"
    const val NEW_TITLE = "Nova API"

    const val NAME_FIELD = "Nome"
    const val NAME_PLACEHOLDER = "Como ela aparece ao escolher um modelo"
    const val URL_FIELD = "Endereço"
    const val URL_PLACEHOLDER = "https://api.exemplo.com/v1"
    const val URL_HELP_OPENAI = "O endereço base, sem o /chat/completions nem o /responses do fim."
    const val URL_HELP_ANTHROPIC = "O endereço base, sem o /v1/messages do fim."
    const val URL_FIXED = "O endereço não muda, porque a chave salva é dele. Para usar outro, remova a API e adicione de novo."
    const val FORMAT_FIELD = "Formato da API"
    const val FORMAT_COMPLETIONS = "OpenAI, Chat Completions"
    const val FORMAT_RESPONSES = "OpenAI, Responses"
    const val FORMAT_ANTHROPIC = "Anthropic, Messages"
    const val BEARER_ALWAYS = "A chave vai no cabeçalho Authorization: Bearer."
    const val BEARER = "Mandar a chave também em Authorization: Bearer"

    const val MODELS_FIELD = "Modelos"
    const val MODELS_HELP = "O primeiro confere a chave e é o padrão desta API."
    const val MODEL_ID = "Id do modelo"
    const val MODEL_ID_PLACEHOLDER = "Como o serviço o escreve"
    const val MODEL_NAME = "Nome (opcional)"
    const val MODEL_NAME_PLACEHOLDER = "Como você quer vê-lo"
    const val MORE_OPTIONS = "Mais opções"
    const val CONTEXT_WINDOW = "Contexto, em tokens"
    const val MAX_TOKENS = "Resposta máxima, em tokens"
    const val REASONING = "Aceita níveis de raciocínio"
    const val IMAGES = "Lê imagens"
    const val ADD_MODEL = "Adicionar modelo"

    const val KEY_FIELD = "Chave de API"
    const val KEY_HELP = "Fica cifrada no Vault e só vai para o endereço desta API. Dá para salvar depois."
    const val ROW_KEY_HELP = "Fica cifrada no Vault e só vai para o endereço desta API."

    const val CREATE = "Adicionar"
    const val SAVE = "Salvar"
    const val SAVING = "Salvando..."
    const val CANCEL = "Cancelar"

    const val NAME_MISSING = "Dê um nome à API."
    const val URL_INVALID = "O endereço precisa começar com https:// e ser de um site público, sem porta, senha nem parâmetros."
    const val MODEL_ID_MISSING = "Escreva o id do modelo."
    const val MODEL_ID_INVALID = "O id do modelo não leva espaços nem acentos."
    const val MODEL_ID_REPEATED = "Este id já está na lista."
    const val LIMIT = "Você chegou ao limite de APIs personalizadas. Remova uma para adicionar outra."
    const val SAVE_FAILED = "Não foi possível salvar a API. Confira a internet e tente de novo."
    const val GONE = "Esta API não existe mais. Atualize a página."

    const val EDIT = "Editar"
    const val REMOVE = "Remover API"
    const val REMOVE_WARNING =
        "O cadastro e a chave são apagados. Se o modelo padrão ou um agente usa um modelo dela, escolha outro em Agentes."
    const val CONFIRM_REMOVE = "Remover a API"
    const val REMOVING = "Removendo..."
    const val REMOVE_FAILED = "Não foi possível remover a API. Ela continua salva: tente de novo."

    const val NO_ANSWER =
        "A API não respondeu como esperado. Confira o endereço e, em Editar, o formato e o primeiro modelo; ou cole outra chave."
    const val NO_ANSWER_NEXT = "A API não respondeu como esperado. Confira o cadastro ou cole outra chave."

    fun modelTitle(position: Int): String = "Modelo $position"

    fun removeModel(position: Int): String = "Remover o modelo $position"

    fun added(name: String): String = "API $name adicionada."

    fun saved(name: String): String = "API $name salva."

    fun tokensInvalid(
        min: String,
        max: String,
    ): String = "Escreva um número de $min a $max."

    fun modelCount(count: Int): String = if (count == 1) "1 modelo" else "$count modelos"

    fun editLabel(name: String): String = "Editar a API $name"

    fun removeLabel(name: String): String = "Remover a API $name"

    fun removeQuestion(name: String): String = "Remover a API $name?"

    fun removed(name: String): String = "API $name removida."
}
