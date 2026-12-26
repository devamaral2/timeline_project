package app.braid.mobile.domain.vault

/** Os limites da chave, os do contrato (`@repo/contracts/vault`). */
const val VAULT_KEY_MIN_LENGTH = 8
const val VAULT_KEY_MAX_LENGTH = 4096

/** De quanto em quanto tempo a tela pergunta pela conferência: o `VAULT_POLL_INTERVAL_MS` do `VaultScreen.tsx`. */
const val VAULT_POLL_MS = 1_000L

enum class VaultKeyStatus { Checking, Valid, Rejected }

/** O que se sabe de uma chave guardada: nunca a chave, só os 4 últimos caracteres e a situação. */
data class VaultKey(
    /** `null` na chave curta demais para mostrar o final. */
    val lastFour: String?,
    val status: VaultKeyStatus,
    /** Continua "conferindo" e o worker desistiu: o serviço não respondeu. */
    val checkFailed: Boolean,
    /** Quando foi gravada: separa uma chave nova de outra com o mesmo final. */
    val savedAt: String = "",
)

/** Um serviço do vault; [name] é o do contrato, inclusive um que o app ainda não conhece. */
data class VaultEntry(
    val name: String,
    /** A chave em vigor, já aceita alguma vez. */
    val current: VaultKey? = null,
    /** A nova, que ainda não substituiu a em vigor. */
    val candidate: VaultKey? = null,
) {
    val hasKey: Boolean get() = current != null || candidate != null
}

/** [ready] falso: o servidor não tem o par de chaves do vault e nada pode ser salvo. */
data class VaultOverview(
    val ready: Boolean,
    val entries: List<VaultEntry>,
)

/** As três rotas do vault. O texto da chave só existe na ida do [save]. */
interface VaultRepository {
    suspend fun list(): VaultOverview

    suspend fun save(
        name: String,
        value: String,
    ): VaultEntry

    suspend fun delete(name: String)
}

/** O limite de gravações foi atingido; [retryAfterSeconds] diz quanto esperar, quando a API o manda. */
class VaultRateLimitException(
    val retryAfterSeconds: Long?,
    cause: Throwable,
) : Exception(cause)

/** O vault do servidor não tem o par de chaves: nada foi gravado. */
class VaultNotReadyException(
    cause: Throwable,
) : Exception(cause)

/** A API recusou o formato da chave. */
class VaultInvalidKeyException(
    cause: Throwable,
) : Exception(cause)

class VaultSessionExpiredException(
    cause: Throwable,
) : Exception(cause)
