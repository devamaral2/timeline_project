package app.braid.mobile.data.machines

import app.braid.mobile.domain.machines.CatalogModel
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachineList
import app.braid.mobile.domain.machines.MachineModel
import app.braid.mobile.domain.machines.MachineProgram
import app.braid.mobile.domain.machines.MachineProgramEntry
import app.braid.mobile.domain.machines.MachineProgramState
import app.braid.mobile.domain.machines.ModelFailure
import app.braid.mobile.domain.machines.ModelFit
import app.braid.mobile.domain.machines.ModelRequest
import app.braid.mobile.domain.machines.ModelRequestAction
import app.braid.mobile.domain.machines.ModelState
import app.braid.mobile.domain.machines.OllamaModel
import app.braid.mobile.domain.machines.OllamaTag
import app.braid.mobile.domain.machines.OllamaTags
import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import java.time.OffsetDateTime

/**
 * `/api/ai/machines` e `/api/ai/ollama-models`, as mesmas rotas que o web usa. O `PUT` do relato é do computador: o Android lê,
 * remove e pede de longe que um modelo baixe, pare ou seja excluído. A remoção responde 204; um computador que já saiu é 404.
 */
interface MachinesApi {
    @GET("api/ai/machines")
    suspend fun list(): MachinesDto

    @DELETE("api/ai/machines/{id}")
    suspend fun remove(
        @Path("id") id: String,
    )

    /**
     * `machineModelRequestSchema` no corpo e `machineRequestResultSchema` na resposta. 404 `model_not_on_machine` ou
     * `ollama_model_not_found`, 409 `model_does_not_fit` ou `model_limit_reached`, 422 `ollama_model_not_supported`, 502
     * `ollama_unavailable`.
     */
    @PUT("api/ai/machines/{machineId}/models/{modelId}/request")
    suspend fun requestModel(
        @Path("machineId") machineId: String,
        @Path("modelId") modelId: String,
        @Body body: ModelRequestBodyDto,
    ): MachineResultDto

    /** `ollamaSearchSchema`: as famílias do Ollama que casam com as palavras. 400 busca curta ou longa demais, 502 `ollama_unavailable`. */
    @GET("api/ai/ollama-models")
    suspend fun searchOllama(
        @Query("q") query: String,
    ): OllamaSearchDto

    /** `ollamaTagsSchema`: as versões de uma família. 404 `ollama_model_not_found`, 502 `ollama_unavailable`. */
    @GET("api/ai/ollama-models/tags")
    suspend fun ollamaTags(
        @Query("name") name: String,
    ): OllamaTagsDto

    /** `machineTurnInputSchema` no corpo e `machineTurnAcceptedSchema` na resposta (ADR 0093). 404 sem o computador; 409 com `code`. */
    @POST("api/ai/machines/{machineId}/turns")
    suspend fun sendTurn(
        @Path("machineId") machineId: String,
        @Body body: MachineTurnBodyDto,
    ): MachineTurnAcceptedDto
}

/**
 * `machineTurnInputSchema`: o corpo é fechado. `sessionId` só vai ao continuar a conversa (o `BraidJson` não escreve o nulo), e o
 * Android nunca manda `projectId`: vale o projeto padrão das ações de IA.
 */
@Serializable
data class MachineTurnBodyDto(
    val id: String,
    val modelId: String,
    val message: String,
    val sessionId: String? = null,
    /** A pessoa leu o aviso de dado sensível e enviou mesmo assim. Nulo não vai no corpo. */
    val allowSensitive: Boolean? = null,
)

@Serializable
data class MachineTurnAcceptedDto(
    val requestId: String,
    val turnId: String,
    val created: Boolean,
)

/** `machineModelRequestSchema`: só a ação; o modelo é o que o próprio computador relatou. */
@Serializable
data class ModelRequestBodyDto(
    val action: String,
)

/** `machineRequestResultSchema`: o computador como ficou, com o pedido no modelo. */
@Serializable
data class MachineResultDto(
    val machine: MachineDto,
)

/** `machinesSchema` do `packages/contracts`. */
@Serializable
data class MachinesDto(
    val machines: List<MachineDto>,
    /** O que o app do computador instala (ADR 0093); a API o devolve sempre, mesmo sem computador. */
    val catalog: List<CatalogModelDto>,
)

/** `machineCatalogModelSchema`. */
@Serializable
data class CatalogModelDto(
    val id: String,
    val name: String,
    val company: String,
    val companyId: String,
    val description: String,
    val bytes: Long,
    val ramGb: Int,
) {
    fun toDomain(): CatalogModel = CatalogModel(id, name, company, companyId, description, bytes, ramGb)
}

/** `ollamaSearchSchema`. */
@Serializable
data class OllamaSearchDto(
    val models: List<OllamaModelDto>,
) {
    fun toDomain(): List<OllamaModel> = models.map { OllamaModel(it.name, it.description, it.sizes, it.downloads) }
}

@Serializable
data class OllamaModelDto(
    val name: String,
    val description: String? = null,
    val sizes: List<String> = emptyList(),
    val downloads: Long? = null,
)

/** `ollamaTagsSchema`. */
@Serializable
data class OllamaTagsDto(
    val name: String,
    val tags: List<OllamaTagDto>,
) {
    fun toDomain(): OllamaTags = OllamaTags(name, tags.map { OllamaTag(it.tag, it.id, it.bytes, it.ramGb) })
}

@Serializable
data class OllamaTagDto(
    val tag: String,
    val id: String,
    val bytes: Long,
    val ramGb: Int,
)

fun MachinesDto.toDomain(): MachineList = MachineList(machines.map { it.toDomain() }, catalog.map { it.toDomain() })

/** `machineDtoSchema`. O contrato não tem credencial, e-mail, plano, caminho nem usuário do sistema: o app também não lê. */
@Serializable
data class MachineDto(
    val id: String,
    val name: String,
    val os: String,
    val appVersion: String,
    val programs: List<MachineProgramDto>,
    val models: List<MachineModelDto>,
    val online: Boolean,
    val lastSeenAt: String,
)

/** `machineModelDtoSchema`. O contrato não tem caminho de arquivo, usuário nem URL de download: o app também não lê. */
@Serializable
data class MachineModelDto(
    val id: String,
    val name: String,
    val company: String,
    val companyId: String,
    val bytes: Long,
    val ramGb: Int,
    val description: String? = null,
    /** Nulo enquanto nenhum computador mediu o modelo. */
    val fit: String? = null,
    val state: String,
    val downloadedBytes: Long? = null,
    val failure: String? = null,
    val request: ModelRequestDto? = null,
)

@Serializable
data class ModelRequestDto(
    val id: Long,
    val action: String,
    val requestedAt: String,
)

@Serializable
data class MachineProgramDto(
    val program: String,
    val state: String,
    val version: String? = null,
)

/**
 * Um programa, modelo ou estado que este app não conhece (uma versão nova do contrato) fica de fora da lista, não derruba a página.
 * Uma falha ou um pedido que ele não conhece some do modelo, que segue na lista.
 */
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
        models = models.mapNotNull { it.toDomain() },
        online = online,
        lastSeenAt = OffsetDateTime.parse(lastSeenAt).toInstant(),
    )

private fun MachineModelDto.toDomain(): MachineModel? {
    // Um `fit` que este app não conhece (uma versão nova do contrato) deixa o modelo de fora; nulo é o modelo ainda não medido.
    val fit = if (fit == null) null else ModelFit.entries.firstOrNull { it.code == fit } ?: return null
    val state = ModelState.entries.firstOrNull { it.code == state } ?: return null
    return MachineModel(
        id = id,
        name = name,
        company = company,
        companyId = companyId,
        bytes = bytes,
        ramGb = ramGb,
        description = description,
        fit = fit,
        state = state,
        downloadedBytes = downloadedBytes,
        failure = ModelFailure.entries.firstOrNull { it.code == failure },
        request =
            request?.let { asked ->
                ModelRequestAction.entries.firstOrNull { it.code == asked.action }?.let {
                    ModelRequest(asked.id, it, OffsetDateTime.parse(asked.requestedAt).toInstant())
                }
            },
    )
}
