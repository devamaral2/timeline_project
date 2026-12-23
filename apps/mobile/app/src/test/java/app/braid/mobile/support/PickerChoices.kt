package app.braid.mobile.support

import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.Picked
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection

/** O que o seletor manda quando a pessoa troca o modelo da conversa (e, com [provider], a conexão). */
fun ModelSelector.chooseModel(
    model: String,
    provider: ModelProvider? = null,
) = ask { it.copy(provider = provider ?: it.provider, model = model) }

/** O que o seletor manda quando a pessoa toca num nível. */
fun ModelSelector.chooseEffort(effort: ModelEffort) = ask { it.copy(effort = effort) }

private fun ModelSelector.ask(change: (ModelSelection) -> ModelSelection) {
    val now = state.value
    choose(Picked(change(now.selection ?: return), now.memory))
}
