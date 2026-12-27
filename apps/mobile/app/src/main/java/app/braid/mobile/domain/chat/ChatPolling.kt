package app.braid.mobile.domain.chat

import app.braid.mobile.domain.polling.CHAT_POLL_MS
import app.braid.mobile.domain.polling.CLAUDE_CODE_TIMEOUT_MS
import app.braid.mobile.domain.polling.CONTINUATION_TIMEOUT_MS
import app.braid.mobile.domain.polling.POLL_FAILURES_LIMIT
import app.braid.mobile.domain.polling.PROCESS_TIMEOUT_MS

/**
 * Os tempos do acompanhamento do pedido. O web consulta a cada 1 s (os 3 s valem para o detalhe e as listas), desiste
 * depois de [timeoutMs] (ou de [claudeCodeTimeoutMs], no turno do Claude Code da assinatura) e de [failuresLimit] falhas
 * seguidas.
 */
data class ChatPolling(
    val intervalMs: Long = CHAT_POLL_MS,
    val timeoutMs: Long = PROCESS_TIMEOUT_MS,
    val claudeCodeTimeoutMs: Long = CLAUDE_CODE_TIMEOUT_MS,
    val failuresLimit: Int = POLL_FAILURES_LIMIT,
    /** Quanto o chat espera o worker abrir o turno que continua a conversa; o pedido anulado não abre nenhum. */
    val continuationTimeoutMs: Long = CONTINUATION_TIMEOUT_MS,
)
