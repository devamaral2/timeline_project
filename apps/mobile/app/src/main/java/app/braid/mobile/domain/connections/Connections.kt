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

/** As contas do usuário; [configured] é falso quando o servidor não tem a chave do Composio. */
data class ConnectionsOverview(
    val configured: Boolean,
    val connections: List<Connection>,
)

/** As Conexões do Composio: as contas, o catálogo para buscar e ligar, e desligar uma conta. */
interface ConnectionsRepository {
    /** As contas do usuário (`GET /api/ai/connections`). */
    suspend fun list(): ConnectionsOverview

    /** O catálogo filtrado pelo texto (`GET /api/ai/connections/toolkits`); vazio traz os mais usados. */
    suspend fun searchToolkits(query: String): List<Toolkit>

    /** Abre o Connect Link do serviço (`POST /api/ai/connections`, sem `callbackUrl`) e devolve o endereço onde a pessoa autoriza. */
    suspend fun start(toolkit: String): String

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
