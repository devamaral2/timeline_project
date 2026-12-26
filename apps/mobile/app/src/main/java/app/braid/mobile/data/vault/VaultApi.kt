package app.braid.mobile.data.vault

import app.braid.mobile.domain.vault.VaultEntry
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultOverview
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PUT
import retrofit2.http.Path

/** `/api/ai/vault`, as mesmas rotas que o web usa. Nenhuma resposta traz a chave. */
interface VaultApi {
    @GET("api/ai/vault")
    suspend fun list(): VaultDto

    /** O corpo é `{ value }`: a chave só viaja aqui, nunca no endereço. Responde 202. */
    @PUT("api/ai/vault/{name}")
    suspend fun save(
        @Path("name") name: String,
        @Body body: JsonObject,
    ): VaultEntryDto

    /** Responde 204. */
    @DELETE("api/ai/vault/{name}")
    suspend fun delete(
        @Path("name") name: String,
    )
}

/** `vaultKeySchema` do `packages/contracts`. */
@Serializable
data class VaultKeyDto(
    val lastFour: String? = null,
    val status: String,
    val checkFailed: Boolean,
    val savedAt: String,
    val checkedAt: String? = null,
)

/** `savedVaultEntrySchema`: o nome é texto livre, porque a lista cresce com os provedores de modelos. */
@Serializable
data class VaultEntryDto(
    val name: String,
    val current: VaultKeyDto? = null,
    val candidate: VaultKeyDto? = null,
)

/** `vaultSchema`. */
@Serializable
data class VaultDto(
    val ready: Boolean,
    val keys: List<VaultEntryDto>,
)

/** Como no web, o que não é "conferindo" nem "válida" é recusada. */
internal fun VaultKeyDto.toDomain() =
    VaultKey(
        lastFour = lastFour,
        savedAt = savedAt,
        status =
            when (status) {
                "checking" -> VaultKeyStatus.Checking
                "valid" -> VaultKeyStatus.Valid
                else -> VaultKeyStatus.Rejected
            },
        checkFailed = checkFailed,
    )

internal fun VaultEntryDto.toDomain() = VaultEntry(name = name, current = current?.toDomain(), candidate = candidate?.toDomain())

internal fun VaultDto.toDomain() = VaultOverview(ready = ready, entries = keys.map(VaultEntryDto::toDomain))
