package app.braid.mobile.ui.taskedit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import app.braid.mobile.domain.task.AgentOption

/** O valor da escolha "Escolher pelo pedido": a execução segue o despacho de sempre. Nunca é um perfil. */
private const val AUTO_AGENT = "auto"

private const val AUTO_AGENT_LABEL = "Escolher pelo pedido"

/** O rótulo do agente escolhido; sem escolha, "Escolher pelo pedido". */
internal fun agentChoiceLabel(
    agent: String?,
    options: List<AgentOption>,
): String = if (agent == null) AUTO_AGENT_LABEL else options.firstOrNull { it.name == agent }?.label ?: agent

/**
 * A linha "Agente" do formulário da tarefa agendada: um dos perfis que a API lista ou "Escolher pelo pedido", que
 * deixa a execução seguir o despacho de sempre. Sem perfil nenhum neste ambiente, não aparece.
 */
@Composable
internal fun AgentRow(
    agent: String?,
    options: List<AgentOption>,
    onChange: (String?) -> Unit,
    enabled: Boolean = true,
) {
    if (options.isEmpty()) return
    var open by rememberSaveable { mutableStateOf(false) }
    val shown = agentChoiceLabel(agent, options)
    EditRow("Agente") {
        PickerButton(
            text = shown,
            empty = false,
            description = "Agente: $shown",
            invalid = false,
            onClick = { open = true },
            enabled = enabled,
        )
    }
    if (open) {
        val current = agent ?: AUTO_AGENT
        OptionSheet(
            description = "Agente",
            options =
                listOf(Option(AUTO_AGENT, AUTO_AGENT_LABEL, current == AUTO_AGENT)) +
                    options.map { Option(it.name, it.label, it.name == current) },
            onPick = { picked ->
                open = false
                onChange(picked.takeUnless { it == AUTO_AGENT })
            },
            onDismiss = { open = false },
            leading = {},
        )
    }
}
