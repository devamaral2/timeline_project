package app.braid.mobile.data.requests

import app.braid.mobile.domain.chat.LocalResponder
import kotlinx.serialization.Serializable

/** `local` da conversa local (`localResponderSchema`): o programa do computador que respondeu e o modelo dele. */
@Serializable
data class LocalResponderDto(
    val program: String,
    val model: String? = null,
) {
    fun toDomain() = LocalResponder(program, model)
}
