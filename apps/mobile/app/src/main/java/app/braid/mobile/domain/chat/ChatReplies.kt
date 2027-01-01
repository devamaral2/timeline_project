package app.braid.mobile.domain.chat

import app.braid.mobile.domain.machines.MACHINE_PROVIDER_LABEL
import app.braid.mobile.domain.machines.isMachineProviderId
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.TurnAgent
import app.braid.mobile.domain.request.TurnOption
import app.braid.mobile.domain.request.TurnResponder
import java.util.Locale

/*
 * O Roteador na conversa (spec #509): quem encabeça cada resposta e o que o rodapé diz (`chat-replies.ts` do web).
 */

/** `REPLY_TEXTS` do web. */
object ReplyTexts {
    const val ROUTER = PickerTexts.ROUTER
    const val CONVERSATION = PickerTexts.CONVERSATION
    const val CHOOSING = "Escolhendo o agente..."
    const val OPTIONS = "Escolha uma resposta"
    const val AWAITING = "aguardando resposta"
    const val WRITE_YOUR_OWN = "Ou escreva do seu jeito"
    const val ANSWERED = "Essa pergunta já foi respondida."
    const val QUESTION_GONE = "Não achei essa pergunta nesta conversa. Escreva a resposta."
}

data class Replier(
    val name: String,
    val icon: String,
)

/**
 * Quem encabeça a resposta de um turno: o Roteador quando perguntou, o agente como era na época e, sem agente, a Conversa
 * (o chat ou o próprio app).
 */
fun replierOf(
    options: List<TurnOption> = emptyList(),
    agent: TurnAgent? = null,
): Replier =
    when {
        options.isNotEmpty() -> Replier(ReplyTexts.ROUTER, "router")
        agent != null -> Replier(agent.name, agent.icon)
        else -> Replier(ReplyTexts.CONVERSATION, "conversation")
    }

/**
 * O rodapé de uma resposta: "claude haiku 5.5 · médio · anthropic", os nomes como o seletor os mostra (fora da lista, o id do
 * modelo e sem o serviço). Sem o modelo não há rodapé; sem o esforço, ele só sai. No chat local, no lugar do serviço vai o programa
 * do computador que respondeu: "bonsai 2 9b · no seu computador".
 */
fun replyFooter(
    companies: List<ModelCompany>,
    responder: TurnResponder,
    local: LocalResponder? = null,
): String? {
    if (local != null) {
        return listOfNotNull(responder.model?.takeIf { it.isNotEmpty() }, localName(LocalResponder(local.program)))
            .joinToString(" · ")
            .lowercase(Locale.ROOT)
    }
    val model = responder.model?.takeIf { it.isNotEmpty() } ?: return null
    // O esforço não diz onde o modelo está na lista.
    val choice = findChoice(companies, ModelSelection(responder.provider, model, ModelEffort.Medium))
    // O computador que desligou sai das opções; dele ainda se sabe que foi um computador.
    val away =
        when {
            responder.provider == ModelProvider.ClaudeCode -> "Claude (local)"
            isMachineProviderId(responder.provider.code) -> MACHINE_PROVIDER_LABEL
            else -> null
        }
    val connection = choice?.connection?.name ?: away
    return listOfNotNull(choice?.model?.name ?: model, responder.effort?.label, connection)
        .filter { it.isNotEmpty() }
        .joinToString(" · ")
        .lowercase(Locale.ROOT)
}
