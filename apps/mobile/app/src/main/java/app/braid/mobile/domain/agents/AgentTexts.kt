package app.braid.mobile.domain.agents

/** Os textos da tela Agentes e da ficha (`AGENT_TEXTS` do web), sem o do visitante, que o app não tem. */
object AgentTexts {
    const val SECTION = "Configurações"
    const val SETTINGS_HINT = "Quem responde e com qual modelo"
    const val BACK = "Voltar"
    const val TITLE = "Agentes"
    const val INTRO = "O roteador lê quando usar cada um e passa o pedido adiante. Na dúvida, ele pergunta."
    const val RECEIVING = "Agentes que recebem pedidos"
    const val BEHIND = "Trabalham por trás"
    const val NO_RECEIVERS = "Sem agentes, a conversa responde a tudo."
    const val CREATE = "Criar agente"
    const val CHANGE_ROW_MODEL = "Trocar o modelo"
    const val EDIT = "Editar"
    const val LOADING = "Carregando..."
    const val LOAD_FAILED = "Não deu para carregar os agentes."
    const val RETRY = "Tentar de novo"

    const val NEW_TITLE = "Novo agente"
    const val EDIT_TITLE = "Editar agente"
    const val SUBMIT_NEW = "Criar agente"
    const val SUBMIT_EDIT = "Salvar"
    const val CREATING = "Criando..."
    const val SAVING = "Salvando..."
    const val CLOSE = "Fechar a ficha"
    const val EXAMPLES = "Comece de um exemplo"
    const val NAME = "Nome"
    const val NAME_PLACEHOLDER = "Ex.: Nutrição"
    const val ICON_GROUP = "Ícone do agente"
    const val WHEN = "Quando usar"
    const val WHEN_HELP = "O roteador lê isto para saber que pedidos são deste agente."
    const val WHEN_PLACEHOLDER = "Ex.: refeições, receitas e lista de mercado"
    const val NOT_CHOSEN = "Não recebe pedidos, então o roteador não o escolhe."
    const val HOW = "Como trabalhar"
    const val OPTIONAL = "(opcional)"
    const val HOW_PLACEHOLDER = "Ex.: responda curto e use o que tenho em casa"
    const val ACCESS = "O que pode usar"
    const val FEATURES_TITLE = "Um por um"
    const val FEATURES_HINT = "O que fica desligado não existe para o agente."
    const val CLOSE_FEATURES = "Voltar para o agente"
    const val OWN_SKILLS = "Suas"
    const val APP_SKILLS = "Do app"
    const val TAGS = "Tags"
    const val SEARCH_FEATURES = "Buscar em tudo"
    const val CLEAR_SEARCH = "Limpar a busca"
    const val NO_RESULTS_HINT = "A busca só vê o que as permissões deste agente oferecem."
    const val ALL_ON = "Tudo ligado"
    const val ALL_OFF = "Nada ligado"
    const val TURN_ALL_ON = "Ligar tudo"
    const val TURN_ALL_OFF = "Desligar tudo"
    const val LOCAL_CLAUDE =
        "O Claude (local) usa as ferramentas dele, no seu computador. " +
            "O que você escolhe aqui não vale enquanto ele for o modelo deste agente. Do AGENTS.md, ele só recebe o nome e o Como trabalhar."
    const val PROGRAMS = "Programas do terminal"
    const val ANY_PROGRAM = "Qualquer programa"
    const val CHOSEN_PROGRAMS = "Só os que eu escolher"
    const val PROGRAMS_HELP =
        "Ajuda a evitar enganos, mas não é uma barreira: um programa ligado, como python3 ou git, pode abrir outros."
    const val NO_PROGRAMS = "Sem nenhum programa, o terminal só roda os comandos dele mesmo, como cd e echo."
    const val ADD_PROGRAM = "Outro programa"
    const val PROGRAM_PLACEHOLDER = "Ex.: docker"
    const val ADD = "Acrescentar"
    const val PROGRAM_INVALID = "Escreva só o nome do programa, sem espaços nem pastas."
    const val INSTRUCTIONS_TITLE = "Instruções"
    const val INSTRUCTIONS_HINT =
        "O texto que o agente sempre segue. A base é do app e muda com o que ele pode usar; " +
            "o que você escreve em Como trabalhar entra no fim."
    const val OPEN_AGENT_FILE = "Abrir o AGENTS.md"
    const val FILES_LOADING = "Abrindo..."
    const val FILES_FAILED = "Não deu para abrir os arquivos."
    const val AGENT_FILE_HINT = "É só para ler. Para mudar o fim do texto, edite Como trabalhar na ficha."
    const val SKILL_FILE_HINT = "É só para ler. O agente começa pelo SKILL.md e abre os outros quando ele pede."
    const val RAW_FILES = "Texto bruto"
    const val RENDERED_FILES = "Markdown"
    const val INSTALL_SKILL = "Instalar skill"
    const val INSTALL_TITLE = "Instalar skill"
    const val INSTALL_CLOSE = "Voltar"
    const val INSTALL_HELP = "Uma skill é um texto que o agente segue. Instale só de quem você confia e leia antes no GitHub."
    const val SKILL_SOURCE = "Repositório no GitHub"
    const val SKILL_SOURCE_PLACEHOLDER = "Ex.: anthropics/skills"
    const val SEARCH_SKILLS = "Procurar"
    const val SEARCHING_SKILLS = "Procurando..."
    const val SKILL_EXAMPLES = "Repositórios conhecidos"
    const val INSTALLED_SKILLS = "Instaladas"
    const val READ_SKILL = "Ler no GitHub"
    const val INSTALL = "Instalar"
    const val INSTALLING = "Instalando..."
    const val UPDATE_SKILL = "Atualizar"
    const val SKILL_INSTALLED = "Instalada"
    const val SKILL_FROM_APP = "Já vem com o app"
    const val SKILL_NEEDS_COMPUTER = "Traz programas: só serve a quem usa os arquivos do container."
    const val SKILL_ONLY_WHEN_ASKED = "Só entra quando você pede pelo nome."
    const val SKILL_FAILED = "Não deu certo. Tente de novo."
    const val CREATE_SKILL = "Criar skill"
    const val EDIT_SKILL = "Editar skill"
    const val EDIT_SKILL_HELP = "A mudança vale na hora em todos os agentes que usam esta skill."
    const val CREATED_SKILL = "Criada por você"
    const val SKILL_NAME_PLACEHOLDER = "Ex.: notas-da-versao"
    const val SKILL_DESCRIPTION = "Descrição"
    const val SKILL_DESCRIPTION_HELP = "O agente lê isto para saber quando usar a skill."
    const val SKILL_DESCRIPTION_PLACEHOLDER = "Ex.: escreve as notas da versão. Use quando eu pedir o que mudou"
    const val SKILL_INSTRUCTIONS = "Instruções"
    const val SKILL_INSTRUCTIONS_HELP = "O passo a passo que ele segue. Aceita Markdown."
    const val SKILL_INSTRUCTIONS_PLACEHOLDER = "1. Leia os commits desde a última tag.\n2. Escreva uma linha por mudança."
    const val READY_SKILL = "Ver pronto"
    const val BACK_TO_SKILL = "Voltar para o texto"
    const val SKILL_OPEN_FAILED = "Não deu para abrir a skill."
    const val REMOVE_SKILL = "Remover skill"
    const val REMOVE_SKILL_WARNING = "O texto se perde."
    const val MODEL = "Modelo"
    const val MODELS_UNAVAILABLE = "Não deu para abrir os modelos. Confira se há um serviço ligado e tente de novo."
    const val REMOVE = "Remover agente"
    const val CONFIRM_REMOVE = "Remover"
    const val REMOVING = "Removendo..."
    const val CANCEL = "Cancelar"

    const val SAVE_FAILED = "Não deu para salvar. Tente de novo."
    const val REMOVE_FAILED = "Não deu para remover. Tente de novo."

    fun editAgent(name: String) = "Editar $name"

    fun rowLabel(
        name: String,
        whenToUse: String,
        model: String,
        action: String,
    ) = "$name. $whenToUse. Modelo: $model. $action"

    fun changeIcon(label: String) = "Trocar o ícone, agora: $label"

    fun changeModel(model: String) = "Trocar o modelo, agora: $model"

    fun results(count: String) = if (count == "1") "1 resultado" else "$count resultados"

    fun noResults(query: String) = "Nada com “$query”."

    fun someOn(
        on: String,
        total: String,
    ) = "$on de $total"

    fun programLimit(limit: String) = "São no máximo $limit programas."

    fun readSkillFiles(name: String) = "Ver os arquivos de $name"

    fun availableSkills(source: String) = "Skills de $source"

    fun readSkillLabel(name: String) = "Ler $name no GitHub"

    fun installLabel(name: String) = "Instalar $name"

    fun updateSkillLabel(name: String) = "Atualizar $name"

    fun installedOn(name: String) = "$name instalada e ligada neste agente. Salve o agente para valer."

    fun installedOff(name: String) = "$name instalada. Ela traz programas, então só aparece em agentes que usam os arquivos do container."

    fun updated(name: String) = "$name atualizada."

    fun skippedFiles(count: String) = "Arquivos deixados de fora por serem imagem ou grandes demais: $count."

    fun removeSkillLabel(name: String) = "Remover $name"

    fun removeSkillTitle(name: String) = "Remover $name de todos os agentes?"

    fun skillRemoved(name: String) = "$name removida."

    fun editSkillLabel(name: String) = "Editar $name"

    fun skillTaken(name: String) = "$name já existe. Escolha outro nome."

    fun skillCreated(name: String) = "$name criada e ligada neste agente. Salve o agente para valer."

    fun skillEdited(name: String) = "$name mudou em todos os agentes que a usam."

    fun removeTitle(name: String) = "Remover $name?"

    fun created(name: String) = "$name criado."

    fun saved(name: String) = "$name salvo."

    fun removed(name: String) = "Agente removido: $name."
}

/** Os ícones que um agente pode ter, na ordem da grade, com o nome de cada um. */
val AGENT_ICON_LABELS: Map<String, String> =
    linkedMapOf(
        "code" to "Código",
        "search" to "Lupa",
        "glasses" to "Óculos",
        "shield" to "Escudo",
        "bot" to "Robô",
        "lightbulb" to "Lâmpada",
        "apple" to "Maçã",
        "wallet" to "Carteira",
        "house" to "Casa",
        "heart-pulse" to "Coração",
        "dumbbell" to "Halter",
        "book-open" to "Livro",
        "graduation-cap" to "Formatura",
        "plane" to "Avião",
        "car" to "Carro",
        "shopping-cart" to "Carrinho",
        "calendar-days" to "Calendário",
        "mail" to "Carta",
        "pen-line" to "Caneta",
        "chart-line" to "Gráfico",
        "scale" to "Balança",
        "wrench" to "Ferramenta",
        "music" to "Música",
        "paw-print" to "Pata",
    )

/** O que faz quem trabalha por trás, antes de [AgentTexts.NOT_CHOSEN]; vazio em quem recebe pedidos. */
fun behindText(kind: PersonAgentKind): String =
    when (kind) {
        PersonAgentKind.Receiver -> ""
        PersonAgentKind.Checker -> "Confere sozinho tudo que vem da internet, antes de os outros agentes lerem."
        PersonAgentKind.Helper -> "Os outros agentes chamam este quando precisam de ajuda."
    }

/** Por que quem trabalha por trás não tem recursos para ligar; vazio em quem recebe pedidos. */
fun behindLimits(kind: PersonAgentKind): String =
    when (kind) {
        PersonAgentKind.Receiver -> ""
        PersonAgentKind.Checker -> "Nenhuma ferramenta: ele só lê e confere."
        PersonAgentKind.Helper -> "Só lê páginas da internet, e só quando o agente que o chamou também pode."
    }

/** O que acontece ao remover, por tipo. */
fun removalText(kind: PersonAgentKind): String =
    when (kind) {
        PersonAgentKind.Receiver -> "O roteador deixa de escolher este agente. As conversas antigas continuam."
        PersonAgentKind.Checker -> "A conferência do que vem da internet continua, com o modelo do app."
        PersonAgentKind.Helper -> "Os outros agentes continuam pedindo ajuda, com o modelo da conversa."
    }
