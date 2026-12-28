package app.braid.mobile.domain.connections

/** Um serviço do catálogo do Composio (o "toolkit"): Gmail, GitHub, Notion... */
data class Toolkit(
    /** O identificador no Composio (`gmail`, `github`); é o que o `POST` recebe. */
    val slug: String,
    val name: String,
    /** O endereço do logo; `null` quando o Composio não tem. */
    val logo: String?,
    val description: String?,
)

/** A situação da conta no Composio: só [Active] funciona; as outras pedem reconectar. */
enum class ConnectionStatus {
    Active,
    Expired,
    Failed,
    Inactive,
}

/** Uma conta do usuário ligada a um serviço; [id] é o que o `DELETE` recebe. */
data class Connection(
    val id: String,
    val toolkit: Toolkit,
    val status: ConnectionStatus,
    val alias: String?,
)

/** As contas do usuário; [configured] é falso quando ele não tem uma chave do Composio em uso. */
data class ConnectionsOverview(
    val configured: Boolean,
    val connections: List<Connection>,
)

/** Links oficiais de documentação de um serviço no Composio e do próprio serviço. */
data class ToolkitDocLinks(
    val composioMcpUrl: String,
    val composioToolkitUrl: String,
    val serviceAppUrl: String?,
)

/** Nível de acesso de uma ferramenta do Composio. */
enum class ToolAccess {
    Read,
    Write,
    Send,
}

/** Parâmetro de entrada de uma ferramenta do Composio. */
data class ToolParam(
    val name: String,
    val type: String,
    val required: Boolean,
    val description: String?,
)

/** Ferramenta disponível em um toolkit do Composio. */
data class ToolkitTool(
    val slug: String,
    val name: String,
    val description: String,
    val access: ToolAccess,
    val enabledInChat: Boolean,
    val params: List<ToolParam>,
)

/** Grupo de capacidades do guia inicial em português gerado para um toolkit. */
data class GuideCapability(
    val group: String,
    val access: ToolAccess,
    val accessHint: String?,
    val items: List<String>,
)

/** Exemplo de uso no chat para o guia inicial de um toolkit. */
data class GuideExample(
    val command: String?,
    val prompt: String,
)

/** Conteúdo do guia inicial em português gerado pelo agente para um toolkit. */
data class GuideContent(
    val overview: String,
    val capabilities: List<GuideCapability>,
    val examples: List<GuideExample>,
    val caveats: List<String>,
    val officialMcpDocUrl: String,
)

/** Estado do guia inicial em português gerado na primeira visita. */
enum class GuideStatus {
    Generating,
    Ready,
    Failed,
    Unavailable,
}

/**
 * Estado completo do guia inicial de um toolkit. Gerando de novo ou com a tentativa nova falha, `content` é o guia anterior
 * quando houver: a tela o mostra até o novo ficar pronto.
 */
data class GuideState(
    val status: GuideStatus,
    val content: GuideContent?,
    val toolCount: Int?,
    val generatedAt: String?,
    val error: String?,
    /** Quando a próxima atualização cabe no limite (3 por serviço em 7 dias); nulo quando cabe agora. */
    val refreshAvailableAt: String? = null,
)

/** Situação de suporte do toolkit no chat do Braid. */
enum class ChatSupportStatus {
    Enabled,
    Planned,
}

/** Suporte atual do toolkit nos comandos do chat. */
data class ChatSupport(
    val status: ChatSupportStatus,
    val command: String?,
    val label: String,
)

/** Detalhe completo de um serviço do Composio: contas, links oficiais, ferramentas e guia inicial. */
data class ToolkitDetail(
    val slug: String,
    val name: String,
    val logo: String?,
    val description: String?,
    val categories: List<String>,
    val authSchemes: List<String>,
    val toolsCount: Int?,
    val docs: ToolkitDocLinks,
    /** O que pedir para ligar a conta de um serviço sem login; nulo quando ele tem login no Composio. */
    val keyForm: ServiceKeyForm?,
    val accounts: List<Connection>,
    val chatSupport: ChatSupport,
    val tools: List<ToolkitTool>,
    val guide: GuideState,
) {
    fun toToolkit(): Toolkit = Toolkit(slug = slug, name = name, logo = logo, description = description)
}

/** A pessoa não tem uma chave do Composio utilizável (409 nas rotas de Conexões). */
class ConnectionKeyMissingException(
    cause: Throwable? = null,
) : Exception("Falta a sua chave do Composio.", cause)

/** O serviço não existe no projeto do Composio da pessoa. */
class ToolkitNotFoundException(
    cause: Throwable? = null,
) : Exception("Serviço não encontrado.", cause)

/** A API recusou a atualização do guia porque há pedidos demais em andamento (429 `open_run_limit`): [text] é o do servidor. */
class GuideRefreshRefusedException(
    val text: String,
    cause: Throwable? = null,
) : Exception(text, cause)

/** A API recusou a atualização do guia (429): o serviço já teve 3 na semana. */
class GuideRefreshLimitException(
    cause: Throwable? = null,
) : Exception("O guia deste serviço já foi atualizado 3 vezes nesta semana.", cause)

/** As Conexões do Composio: as contas, o catálogo, os detalhes de cada serviço, o guia inicial e ligar/desligar contas. */
interface ConnectionsRepository {
    /** As contas do usuário (`GET /api/ai/connections`). */
    suspend fun list(): ConnectionsOverview

    /** O catálogo filtrado pelo texto (`GET /api/ai/connections/toolkits`); vazio traz os mais usados. */
    suspend fun searchToolkits(query: String): List<Toolkit>

    /** Detalhe completo do serviço, contas, docs, ferramentas e guia (`GET /api/ai/connections/toolkits/{slug}`). */
    suspend fun detail(slug: String): ToolkitDetail

    /** Solicita regeneração do guia inicial (`POST /api/ai/connections/toolkits/{slug}/guide/refresh`). */
    suspend fun refreshGuide(slug: String): GuideState

    /** Pede o próximo passo de "Conectar" (`POST /api/ai/connections`, sem `callbackUrl`): o Connect Link ou a chave do serviço. */
    suspend fun start(toolkit: String): ConnectionStart

    /** Liga a conta de um serviço sem login com os dados que ele pede (o mesmo `POST`, com `credentials`); só o Composio os guarda. */
    suspend fun connectWithKey(
        toolkit: String,
        credentials: Map<String, String>,
    )

    /** Desconecta a conta (`DELETE /api/ai/connections/{id}`). */
    suspend fun disconnect(id: String)
}

/** O texto da situação, o mesmo do web. */
fun ConnectionStatus.label(): String =
    when (this) {
        ConnectionStatus.Active -> "Conectada"
        ConnectionStatus.Expired -> "Expirada — reconecte"
        ConnectionStatus.Failed -> "Falhou — reconecte"
        ConnectionStatus.Inactive -> "Desativada — reconecte"
    }

/** "apelido · situação" ou só a situação, como a linha de baixo da conta no web. */
fun Connection.detailLine(): String = (alias?.let { "$it · " } ?: "") + status.label()

/** Rótulo em caixa alta do nível de acesso de uma ferramenta, igual ao web. */
fun ToolAccess.label(): String =
    when (this) {
        ToolAccess.Read -> "LEITURA"
        ToolAccess.Write -> "ESCRITA"
        ToolAccess.Send -> "ENVIO"
    }
