package app.braid.mobile.domain.accesskey

/**
 * Os textos da tela "Chaves de acesso", os mesmos do `lib/access-keys/texts.ts` do web; o `AccessKeyContractTest`
 * confere um por um.
 */
object AccessKeyTexts {
    const val EYEBROW = "MCP"
    const val TITLE = "Chaves de acesso"
    const val INTRO =
        "Uma chave de acesso liga o seu agente (Claude Code, Codex ou outro) a este app. Com ela, o agente lê e altera " +
            "as suas tarefas, notas e projetos como se fosse você. Guarde a chave como uma senha."
    const val SETTINGS_HINT = "Ligar o seu agente a este app pelo MCP"

    const val LOADING = "Carregando chaves…"
    const val EMPTY = "Você ainda não tem nenhuma chave. Crie a primeira para ligar o seu agente."
    const val LIST_FAILURE = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"
    const val SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para ver as suas chaves."
    const val SIGN_IN_AGAIN = "Entrar de novo"

    const val NEW_KEY_TITLE = "Sua chave nova"
    const val NEW_KEY_WARNING = "Copie agora: esta chave não será mostrada de novo."
    const val NEW_KEY_FIELD = "Chave nova"
    const val COPY_KEY = "Copiar chave"
    const val KEY_COPIED = "Chave copiada"
    const val DISMISS_KEY = "Já guardei a chave"

    const val SETUP_TITLE = "Configuração pronta"
    const val SETUP_WITH_KEY = "Escolha o seu agente e copie. A chave nova já vai dentro."
    const val SETUP_WITHOUT_KEY = "Escolha o seu agente, copie e troque COLE_SUA_CHAVE_AQUI pela chave que você guardou."
    const val COPY = "Copiar"
    const val COPIED = "Copiado"
    const val COPY_FAILURE = "Não foi possível copiar. Selecione o texto e copie à mão."

    const val CREATE_TITLE = "Criar chave"
    const val NAME_FIELD = "Nome da chave"
    const val NAME_PLACEHOLDER = "Por exemplo: meu notebook"
    const val NAME_REQUIRED = "Dê um nome para a chave."
    const val VALIDITY_FIELD = "Validade"
    const val CREATE = "Criar chave"
    const val CREATING = "Criando…"
    const val CREATE_FAILURE = "Não foi possível criar a chave. Confira a internet e tente de novo."

    const val LIST_TITLE = "Suas chaves"
    const val REVOKE = "Revogar"
    const val REVOKE_NOW = "Revogar agora"
    const val REVOKING = "Revogando…"
    const val CANCEL = "Cancelar"
    const val REVOKE_FAILURE = "Não foi possível revogar a chave. Ela continua valendo: tente de novo."

    fun lastFour(lastFour: String): String = "termina em $lastFour"

    fun copySetupLabel(agent: String): String = "Copiar configuração do $agent"

    fun setupCopied(agent: String): String = "Configuração do $agent copiada"

    fun creationLimit(wait: String): String = "Você criou chaves demais em pouco tempo. Espere $wait e tente de novo."

    fun revokeLabel(name: String): String = "Revogar $name"

    fun revokeConfirmation(name: String): String =
        "Revogar “$name”? O agente que usa esta chave para de funcionar na hora. Não dá para desfazer."

    fun revoked(name: String): String = "Chave $name revogada"
}
