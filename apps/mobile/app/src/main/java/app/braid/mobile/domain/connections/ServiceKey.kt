package app.braid.mobile.domain.connections

/** Um dado que o serviço sem login pede para ligar a conta. */
data class ServiceKeyField(
    /** O nome no Composio (`generic_api_key`); é a chave do dado no `POST`. */
    val name: String,
    val label: String,
    val description: String?,
    val required: Boolean,
    /** Escondido como senha; o endereço da conta, por exemplo, não é. */
    val secret: Boolean,
    val defaultValue: String?,
)

/** O que um serviço sem login pede para ligar a conta, quase sempre só a chave de API, e onde pegá-la. */
data class ServiceKeyForm(
    val fields: List<ServiceKeyField>,
    val helpUrl: String?,
)

/** O próximo passo de "Conectar", que o servidor decide. */
sealed interface ConnectionStart {
    /** A pessoa autoriza a conta na página do Composio. */
    data class Login(
        val url: String,
    ) : ConnectionStart

    /** O serviço não tem login: a chave dele é colada no app. */
    data class AskKey(
        val form: ServiceKeyForm,
    ) : ConnectionStart
}

/** O Composio não aceitou os dados do serviço (400 ou 422 ao ligar com chave). */
class ServiceKeyRejectedException(
    cause: Throwable? = null,
) : Exception(ServiceKeyTexts.REJECTED, cause)

/** Os serviços que a pesquisa dos agentes chama com a chave de Provedores, e não pelo Composio (ADR 0094). */
private val SEARCH_SERVICES = setOf("exa", "firecrawl")

/** O que as Conexões dizem ao ligar um serviço por chave de API: os textos de `lib/connections/service-key-texts.ts` do web. */
object ServiceKeyTexts {
    /** A seção nos detalhes do serviço. */
    const val TITLE = "Chave de API"
    const val PLACEHOLDER = "Cole a chave aqui"
    const val HELP = "A chave fica guardada no seu projeto do Composio."

    /** Com uma conta já ligada. */
    const val ANOTHER_ACCOUNT = "Cada chave salva cria mais uma conta: para trocar, salve a nova e desconecte a antiga."
    const val SEARCH_HINT = "A pesquisa dos agentes não usa esta chave, e sim a que você salva em Configurações → Provedores."
    const val SAVE = "Salvar no Composio"
    const val SAVING = "Salvando…"
    const val CANCEL = "Cancelar"
    const val REJECTED = "O Composio não aceitou estes dados. Confira e tente de novo."
    const val FAILED = "Não foi possível salvar a chave. Tente novamente."

    fun dialogTitle(service: String) = "Conectar $service"

    fun optional(label: String) = "$label (opcional)"

    fun getKey(service: String) = "Pegar a chave em $service"

    fun saved(service: String) = "Chave de $service salva no Composio."

    /** A ajuda embaixo dos campos: onde a chave fica e o que ela não muda. */
    fun help(
        slug: String,
        hasAccount: Boolean,
    ): String =
        listOfNotNull(
            HELP,
            ANOTHER_ACCOUNT.takeIf { hasAccount },
            SEARCH_HINT.takeIf { slug in SEARCH_SERVICES },
        ).joinToString(" ")
}
