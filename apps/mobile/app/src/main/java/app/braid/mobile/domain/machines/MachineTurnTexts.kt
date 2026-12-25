package app.braid.mobile.domain.machines

/**
 * Os textos da conversa com o modelo de um computador (ADR 0093), os de `lib/machines/local-turn.ts` e do contrato
 * (`MACHINE_TURN_ERROR_MESSAGES`): o `MachineTurnContractTest` confere um por um contra a fixture `machine-turn-errors`.
 */
object MachineTurnTexts {
    /** Nada vai ao computador junto da mensagem além do texto: sem arquivo, imagem nem ferramenta (`LOCAL_CHAT_NOTE`). */
    const val LOCAL_CHAT_HINT = "Conversa só de texto, sem arquivos nem ferramentas."

    /** O 404 do envio: o computador já saiu da lista da pessoa. */
    const val NOT_FOUND = "Esse computador não está mais na sua lista."

    /** O que o chat diz enquanto espera o modelo do computador: "Bonsai 2 9B respondendo no seu computador". */
    fun pending(model: String): String = "$model respondendo no seu computador"

    /** O texto da recusa que o web dá ao envio, pelo status e pelo `code` do corpo; `null` nas que não são da conversa. */
    fun refusal(
        status: Int,
        code: String?,
    ): String? =
        when {
            status == NOT_FOUND_STATUS -> NOT_FOUND
            else -> MachineTurnRefusal.entries.firstOrNull { it.code == code }?.text
        }

    private const val NOT_FOUND_STATUS = 404
}

/** Os `code` das recusas de um turno pedido de longe (`MACHINE_TURN_ERROR_CODES`), com o texto de cada uma. */
enum class MachineTurnRefusal(
    val code: String,
    val text: String,
) {
    MachineOffline("machine_offline", "Esse computador está desligado. Abra o app dele e tente de novo."),
    ModelNotReady("model_not_ready", "Esse modelo não está baixado nesse computador."),
    ConversationElsewhere("conversation_elsewhere", "Essa conversa só continua no computador em que ela começou."),
    TurnOpen("turn_open", "Essa conversa ainda está respondendo. Espere o fim ou pare a resposta."),
    TurnIdReused("turn_id_reused", "Esse envio já foi usado para outra mensagem."),
    NoTurnToStop("no_turn_to_stop", "Não há resposta em andamento para parar."),
}
