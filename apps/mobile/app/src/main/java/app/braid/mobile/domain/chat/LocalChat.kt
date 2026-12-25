package app.braid.mobile.domain.chat

/** O `program` da conversa em que quem respondeu foi o modelo do computador (o `llama-server` dele, ADR 0091). */
const val LOCAL_MODEL_PROGRAM = "local-model"

/** O programa do computador da pessoa que respondeu na conversa local (`LocalResponderDto`, ADR 0032). */
data class LocalResponder(
    val program: String,
    val model: String? = null,
)

/**
 * Quem respondeu na conversa local, como a lista, o detalhe e o rastro o nomeiam (`localName` de `lib/tasks/local-chat.ts`):
 * o programa, ou o nome do modelo quando quem respondeu foi o modelo do computador.
 */
fun localName(local: LocalResponder?): String =
    when (local?.program) {
        "claude" -> "Claude (local)"
        "opencode" -> "OpenCode (local)"
        "codex" -> "Codex (local)"
        else -> local?.model ?: "No seu computador"
    }

/** Por que o campo de mensagem da conversa local fica desligado: só o computador de origem roda o programa. */
const val LOCAL_READ_ONLY_TEXT = "Só o computador de origem continua esta conversa. Aqui você pode lê-la e mudar a situação."
