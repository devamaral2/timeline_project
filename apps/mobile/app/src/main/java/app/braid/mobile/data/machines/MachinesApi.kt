package app.braid.mobile.data.machines

import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachineProgram
import app.braid.mobile.domain.machines.MachineProgramEntry
import app.braid.mobile.domain.machines.MachineProgramState
import kotlinx.serialization.Serializable
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Path
import java.time.OffsetDateTime

/**
 * `/api/ai/machines`, as mesmas rotas que o web usa. O `PUT` do relato é do app do computador: o Android só lê e remove.
 * A remoção responde 204; um computador que já saiu é 404.
 */
interface MachinesApi {
    @GET("api/ai/machines")
    suspend fun list(): MachinesDto

    @DELETE("api/ai/machines/{id}")
    suspend fun remove(
        @Path("id") id: String,
    )
}

/** `machinesSchema` do `packages/contracts`. */
@Serializable
data class MachinesDto(
    val machines: List<MachineDto>,
)

/** `machineDtoSchema`. O contrato não tem credencial, e-mail, plano, caminho nem usuário do sistema: o app também não lê. */
@Serializable
data class MachineDto(
    val id: String,
    val name: String,
    val os: String,
    val appVersion: String,
    val programs: List<MachineProgramDto>,
    val online: Boolean,
    val lastSeenAt: String,
)

@Serializable
data class MachineProgramDto(
    val program: String,
    val state: String,
    val version: String? = null,
)

/** Um programa ou estado que este app não conhece (uma versão nova do contrato) fica de fora da lista, não derruba a página. */
fun MachineDto.toDomain(): Machine =
    Machine(
        id = id,
        name = name,
        os = os,
        appVersion = appVersion,
        programs =
            programs.mapNotNull { entry ->
                val program = MachineProgram.entries.firstOrNull { it.code == entry.program } ?: return@mapNotNull null
                val state = MachineProgramState.entries.firstOrNull { it.code == entry.state } ?: return@mapNotNull null
                MachineProgramEntry(program, state, entry.version)
            },
        online = online,
        lastSeenAt = OffsetDateTime.parse(lastSeenAt).toInstant(),
    )
