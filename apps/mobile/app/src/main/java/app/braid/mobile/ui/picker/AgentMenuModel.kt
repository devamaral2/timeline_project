package app.braid.mobile.ui.picker

/** Um alvo do menu: a Conversa, o Roteador ou um agente, com o modelo que ele usa. */
internal data class AgentMenuItem(
    val key: String,
    val name: String,
    val whenToUse: String,
    val icon: String,
    /** A empresa do modelo próprio, para o logo; ausente sem modelo próprio. */
    val company: String?,
    val modelName: String,
)

internal enum class AgentsStatus { Loading, Failed, Ready }

internal class AgentMenuModel(
    /** Os grupos, separados por um traço: Conversa; Roteador e quem recebe pedidos; quem trabalha por trás. */
    val groups: List<List<AgentMenuItem>>,
    val status: AgentsStatus,
    val onRetry: () -> Unit,
    val onSelect: (String) -> Unit,
    /** O pé do menu, com os agentes lidos: criar um agente e, no agente atual, editar. */
    val onCreate: () -> Unit,
    val edit: AgentMenuEdit? = null,
)

internal class AgentMenuEdit(
    val name: String,
    val onEdit: () -> Unit,
)

/** O mesmo menu, que se fecha antes de abrir a ficha. */
internal fun AgentMenuModel.closing(close: () -> Unit) =
    AgentMenuModel(
        groups = groups,
        status = status,
        onRetry = onRetry,
        onSelect = onSelect,
        onCreate = {
            close()
            onCreate()
        },
        edit =
            edit?.let {
                AgentMenuEdit(it.name) {
                    close()
                    it.onEdit()
                }
            },
    )
