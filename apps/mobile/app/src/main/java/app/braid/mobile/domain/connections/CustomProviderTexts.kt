package app.braid.mobile.domain.connections

/** O que a seção "Outros provedores" de Conexões diz: os textos de `lib/connections/custom-providers.ts` do web e as recusas do contrato. */
object CustomProviderTexts {
    const val TITLE = "Outros provedores"
    const val INTRO =
        "Para usar modelos de um serviço que não está em Provedores: basta ele ser compatível com a API da OpenAI. " +
            "Não precisa do Composio."
    const val EMPTY = "Nenhum provedor adicionado ainda."
    const val LOAD_FAILED = "Não foi possível carregar os seus provedores. Confira a internet e tente de novo."
    const val LOADING = "Carregando os seus provedores..."
    const val RETRY = "Tentar de novo"
    const val ADD = "Adicionar provedor"
    const val ADDING = "Adicionando..."
    const val SUBMIT = "Adicionar"
    const val CANCEL = "Cancelar"
    const val EDIT = "Editar"
    const val CLOSE = "Fechar"

    const val NAME = "Nome"
    const val NAME_PLACEHOLDER = "Como você quer chamá-lo"
    const val ADDRESS = "Endereço da API"
    const val ADDRESS_PLACEHOLDER = "https://modelos.exemplo.com/v1"
    const val ADDRESS_HELP = "O endereço base que o serviço informa, quase sempre terminado em /v1."
    const val ADDRESS_LOCKED = "O endereço não muda. Para usar outro, remova este provedor e adicione de novo."
    const val MODELS = "Modelos"
    const val MODELS_HELP = "O identificador é o que o serviço espera receber. O primeiro modelo da lista confere a chave."
    const val MODEL_ID = "Identificador do modelo"
    const val MODEL_NAME = "Nome do modelo (opcional)"
    const val ADD_MODEL = "Adicionar modelo"
    const val KEY = "Chave de API"
    const val KEY_PLACEHOLDER = "Cole a chave aqui"
    const val SAVE = "Salvar alterações"
    const val SAVING = "Salvando..."

    const val NAME_MISSING = "Dê um nome ao provedor."
    const val MODEL_MISSING = "Informe o identificador de pelo menos um modelo."
    const val MODEL_SPACES = "O identificador do modelo não tem espaços nem acentos."
    const val KEY_MISSING = "Cole a chave que o serviço deu a você."
    const val SAVE_FAILED = "Não foi possível salvar. Confira a internet e tente de novo."
    const val NO_ANSWER = "Não consegui conferir a chave. Confira o endereço e o primeiro modelo, e cole a chave de novo."
    const val NO_ANSWER_NEW = "Não consegui conferir a chave nova. A anterior continua valendo."

    const val REMOVE = "Remover provedor"
    const val REMOVE_WARNING = "A chave dele também é apagada, e os agentes e as conversas que o usam vão pedir outro modelo."
    const val CONFIRM_REMOVE = "Remover o provedor"
    const val REMOVING = "Removendo..."
    const val REMOVE_FAILED = "Não foi possível remover o provedor. Tente de novo."

    const val ADDRESS_INVALID = "Use um endereço público que comece com https://, sem porta, como https://modelos.exemplo.com/v1."
    const val NAME_TAKEN = "Você já tem um provedor com esse nome. Escolha outro."
    const val LIMIT_REACHED = "Você chegou ao limite de $MAX_CUSTOM_PROVIDERS provedores. Remova um para adicionar outro."

    fun editLabel(name: String): String = "Editar $name"

    fun closeLabel(name: String): String = "Fechar $name"

    fun removeModel(position: Int): String = "Tirar o modelo $position"

    fun saved(name: String): String = "$name salvo."

    fun keyNotSaved(
        name: String,
        reason: String,
    ): String = "$name foi adicionado, mas sem a chave. $reason"

    fun removeQuestion(name: String): String = "Remover $name?"

    fun removed(name: String): String = "$name removido."
}
