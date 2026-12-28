package app.braid.mobile.data.machinefolders

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.machinefolders.MACHINE_FOLDERS_WAIT_SECONDS
import app.braid.mobile.domain.machinefolders.MachineFolder
import app.braid.mobile.domain.machinefolders.MachineFolders
import app.braid.mobile.domain.machinefolders.OpenedFolder
import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.POST
import retrofit2.http.Path
import java.time.Duration

/**
 * `/api/ai/machines/{machineId}/folders` e `.../folders/open`, as mesmas rotas que o web usa (ADR 0102). Só a sessão entra. A
 * API espera o app do computador responder, até [MACHINE_FOLDERS_WAIT_SECONDS] s por pergunta: o prazo de leitura daqui é maior que isso
 * ([MACHINE_FOLDERS_READ_TIMEOUT]) e nunca o padrão do cliente. Sem `Idempotency-Key`: o web também não manda, e as duas
 * rotas são POST de leitura e de ligação que se repetem sem efeito.
 */
interface MachineFoldersApi {
    @POST("api/ai/machines/{machineId}/folders")
    suspend fun folders(
        @Path("machineId") machineId: String,
        @Body body: MachineFoldersBodyDto,
    ): MachineFoldersDto

    @POST("api/ai/machines/{machineId}/folders/open")
    suspend fun open(
        @Path("machineId") machineId: String,
        @Body body: OpenMachineFolderBodyDto,
    ): OpenedMachineFolderDto
}

/**
 * Abrir faz a API esperar o computador duas vezes (conferir a pasta e ligar o projeto), cada uma por até
 * [MACHINE_FOLDERS_WAIT_SECONDS] s; o app espera as duas e mais 15 s de folga de rede.
 */
val MACHINE_FOLDERS_READ_TIMEOUT: Duration = Duration.ofSeconds(2L * MACHINE_FOLDERS_WAIT_SECONDS + 15L)

fun createMachineFoldersApi(clients: ApiClientFactory): MachineFoldersApi =
    clients.create(MachineFoldersApi::class.java, MACHINE_FOLDERS_READ_TIMEOUT)

/** `machineFoldersInputSchema`: o corpo é fechado, e `""` (a pasta pessoal) tem de ir (sem valor padrão, o `BraidJson` o escreve). */
@Serializable
data class MachineFoldersBodyDto(
    val path: String,
)

/** `openMachineFolderInputSchema`. `replace` só vai quando é `true`: o `BraidJson` não escreve o nulo. */
@Serializable
data class OpenMachineFolderBodyDto(
    val path: String,
    val name: String,
    val replace: Boolean? = null,
)

/** `machineFoldersSchema`. */
@Serializable
data class MachineFoldersDto(
    val path: String,
    val repository: Boolean,
    val project: ProjectDto? = null,
    val folders: List<MachineFolderDto>,
    val truncated: Boolean,
)

@Serializable
data class MachineFolderDto(
    val name: String,
    val repository: Boolean,
    val project: ProjectDto? = null,
)

/** `openedMachineFolderSchema`. */
@Serializable
data class OpenedMachineFolderDto(
    val project: ProjectDto,
    val created: Boolean,
)

fun MachineFoldersDto.toDomain() =
    MachineFolders(
        path = path,
        repository = repository,
        project = project?.toDomain(),
        folders = folders.map { MachineFolder(it.name, it.repository, it.project?.toDomain()) },
        truncated = truncated,
    )

fun OpenedMachineFolderDto.toDomain() = OpenedFolder(project.toDomain(), created)
