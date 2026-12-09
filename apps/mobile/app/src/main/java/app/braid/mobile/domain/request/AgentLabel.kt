package app.braid.mobile.domain.request

/*
 * Port de `lib/agent-chat/agent-label.ts`: o rótulo do agente que atendeu um turno ou um passo (spec #321, ADR 0038).
 * Os textos são os do web, conferidos pela fixture `agent-request-text` (`AgentLabelTest`). O perfil chega como texto
 * (nunca como enum): um perfil que este app não conhece não pode derrubar a leitura do pedido inteiro.
 */

private val ProfileLabels =
    mapOf(
        "entidades" to "Entidades",
        "refeicoes" to "Refeições",
        "email" to "E-mail e treinos",
        "whatsapp" to "WhatsApp",
        "geral" to "Geral",
    )

/**
 * O rótulo do agente de um turno ou passo: o do perfil; "Hermes" no turno antigo da rota `hermes` sem perfil; o valor
 * como veio quando o perfil é desconhecido (um perfil novo, ou o agente interno de um passo antigo); e nada no turno que
 * nenhum agente atendeu.
 */
fun agentLabel(
    agent: String?,
    route: RequestRoute? = null,
): String? {
    if (!agent.isNullOrEmpty()) return ProfileLabels[agent] ?: agent
    return if (route == RequestRoute.Hermes) "Hermes" else null
}

/** O rótulo de quem atende uma tarefa de agente pelo cartão: o perfil, ou o Hermes antigo (`hermes`), que ainda não tem perfil. */
fun cardAgentLabel(
    agent: String?,
    hermes: Boolean,
): String? = agentLabel(agent, if (hermes) RequestRoute.Hermes else null)

/** Os rótulos dos turnos de uma conversa: cada um uma vez, na ordem em que apareceu. */
fun agentLabelsOf(turns: List<RequestTurn>): List<String> = turns.mapNotNull { agentLabel(it.agent, it.route) }.distinct()
