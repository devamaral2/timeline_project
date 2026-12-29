package app.braid.mobile.domain.project

/**
 * Os textos da tela "Projetos", do projeto novo e do código do projeto (ADR 0103), os de `lib/projects/texts.ts` do web; o
 * `ProjectsContractTest` os confere um por um. O visitante só leitura do web não existe no app.
 */
object ProjectsTexts {
    const val EYEBROW = "Organização"
    const val TITLE = "Projetos"
    const val SETTINGS_HINT = "Descrição, repositório do GitHub ou pasta do computador"
    const val INTRO =
        "Um projeto reúne tarefas, artefatos e conversas. O código dele pode estar no GitHub ou numa pasta de um computador seu."
    const val LOADING = "Carregando projetos…"
    const val LOAD_FAILED = "Não foi possível carregar os projetos. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"
    const val SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para ver os projetos."
    const val SIGN_IN_AGAIN = "Entrar de novo"
    const val LIST = "Seus projetos"
    const val NO_CODE = "Sem código ligado"

    const val CREATE = "Novo projeto"
    const val NAME = "Nome"
    const val NAME_INVALID = "O nome do projeto tem de 1 a 60 caracteres."
    const val NAME_TAKEN = "Você já tem um projeto com esse nome."
    const val DESCRIPTION = "Descrição"
    const val DESCRIPTION_PLACEHOLDER = "Do que se trata este projeto?"
    const val CODE = "Onde está o código"
    const val CODE_GITHUB = "GitHub"
    const val CODE_FOLDER = "Pasta do computador"
    const val CODE_NONE = "Sem código"
    const val CODE_NONE_HINT = "Dá para ligar um repositório ou uma pasta depois, nos detalhes do projeto."
    const val REPOSITORY = "Repositório do GitHub"
    const val REPOSITORY_PLACEHOLDER = "dono/nome ou o endereço"
    const val REPOSITORY_INVALID = "Escreva como dono/nome ou cole o endereço do repositório no GitHub."
    const val REPOSITORY_HINT =
        "Ligar o repositório não deixa o agente escrever nele sem perguntar. Isso se libera nos detalhes do projeto."
    const val FOLDER_MISSING = "Escolha uma pasta do computador."
    const val SUBMIT = "Criar projeto"
    const val SUBMITTING = "Criando…"
    const val CREATE_FAILED = "Não foi possível criar o projeto. Tente de novo."
    const val LINK_AGAIN = "Tentar ligar de novo"
    const val LINKING = "Ligando…"
    const val SEE_PROJECT = "Ver o projeto"

    const val CODE_TITLE = "Código"
    const val REPOSITORY_NONE = "Nenhum repositório do GitHub."
    const val REPOSITORY_ADD = "Ligar um repositório"
    const val REPOSITORY_CHANGE = "Trocar repositório"
    const val REPOSITORY_REMOVE = "Tirar repositório"
    const val REPOSITORY_FAILED = "Não foi possível mudar o repositório. Tente de novo."
    const val FOLDER_NONE = "Nenhuma pasta de computador."
    const val FOLDER_CHOOSE = "Escolher uma pasta"
    const val FOLDER_CHANGE = "Trocar a pasta"
    const val SAVE = "Salvar"
    const val SAVING = "Salvando…"
    const val CANCEL = "Cancelar"

    /** O nome do voltar dos detalhes do projeto aberto por "Projetos", o de `projectBackLink` do web. */
    const val BACK_TO_PROJECTS = "Voltar para Projetos"

    fun folderOn(computer: String): String = "Pasta no $computer"

    fun folderNotLinked(project: String): String = "O projeto $project foi criado, mas a pasta não foi ligada."

    fun folderLinked(computer: String): String = "A pasta foi ligada no $computer."

    fun repositoryOpen(repository: String): String = "Abrir $repository no GitHub"
}
