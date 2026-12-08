package app.braid.mobile.data.session

import kotlinx.serialization.Serializable

@Serializable
data class StoredSession(
    val accessToken: String,
    val refreshToken: String,
    val userId: String,
    val email: String,
    val name: String,
)

/**
 * Resultado da leitura da sessão guardada: distingue uma ausência real ([Absent]) de uma falha do Keystore
 * ([Unavailable]) enquanto o aparelho ainda está bloqueado ou ocupado.
 */
sealed interface SessionReadResult {
    data class Present(
        val session: StoredSession,
    ) : SessionReadResult

    data object Absent : SessionReadResult

    data object Unavailable : SessionReadResult
}

/** Onde a sessão fica entre uma abertura e outra do app; em produção é cifrado pelo Keystore. */
interface SessionStorage {
    suspend fun read(): StoredSession?

    suspend fun readResult(): SessionReadResult = read()?.let(SessionReadResult::Present) ?: SessionReadResult.Absent

    suspend fun write(session: StoredSession)

    suspend fun clear()
}
