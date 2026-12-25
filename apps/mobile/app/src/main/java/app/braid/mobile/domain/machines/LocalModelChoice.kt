package app.braid.mobile.domain.machines

/**
 * Um modelo que roda no computador da pessoa, escolhido para a conversa (ADR 0093): a mensagem vai até ele pela API. Vale só para
 * a conversa em que foi escolhido: escolher outro modelo, abrir outra conversa ou começar uma nova o tira.
 */
data class LocalModelChoice(
    val machineId: String,
    val modelId: String,
    /** O nome do modelo ("Bonsai 2 9B"), para os avisos. */
    val name: String,
)

/**
 * O modelo pronto de um computador pelo nome que o último turno da conversa tem (`LocalResponder.model`): o app só sabe o nome do
 * que respondeu, e a conversa continua com o mesmo (`localTargetByName` do web). Nulo quando o computador não o tem mais pronto.
 */
fun localTargetByName(
    machines: List<Machine>,
    machineId: String,
    name: String?,
): LocalModelChoice? {
    val model =
        machines
            .firstOrNull { it.id == machineId }
            ?.models
            ?.firstOrNull { it.state == ModelState.Ready && it.name == name }
    return model?.let { LocalModelChoice(machineId, it.id, it.name) }
}
