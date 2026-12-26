package app.braid.mobile.ui.aiedit

import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.request.agentFailureText

/** Por que o envio do pedido falhou, do ponto de vista do chat (o `startFailureCode` do web); as barras de edição o reusam. */
internal fun startFailureCode(failure: Exception): String =
    ((failure as? ChatRequestException)?.failure ?: ChatFailureCode.ConnectionFailed).code

/** A frase da falha de envio: a que o servidor escreveu, ou a do código. */
internal fun startFailureText(failure: Exception): String =
    (failure as? ChatRequestException)?.text ?: agentFailureText(startFailureCode(failure))
