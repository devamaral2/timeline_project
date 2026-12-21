package app.braid.mobile.domain.request

// A parada por prompt injection (porte de `prompt-injection.ts` dos contratos). O servidor escreve o motivo; na conversa e
// nas barras de edição o app mostra o `message` do pedido, e só o erro cru de uma execução perde o código aqui.

const val PROMPT_INJECTION_CODE = "prompt_injection"

private const val PREFIX = "$PROMPT_INJECTION_CODE: "

/** O texto de uma execução que parou por isto, pelo erro que ela guarda; `null` para qualquer outro erro. */
fun promptInjectionRunText(error: String?): String? = error?.takeIf { it.startsWith(PREFIX) }?.removePrefix(PREFIX)

/** O que as telas de execução mostram no lugar do erro cru; um erro sem tradução passa como veio. */
fun agentRunErrorText(error: String): String = sensitiveDataRunText(error) ?: promptInjectionRunText(error) ?: error

/** As falhas em que o `message` do pedido diz o que o código sozinho não diz: o tipo do dado e a origem do conteúdo. */
fun explainedByServer(code: String?): Boolean = code == SENSITIVE_DATA_CODE || code == PROMPT_INJECTION_CODE
