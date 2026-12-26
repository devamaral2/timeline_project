package app.braid.mobile.data.agents

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.RouterModelDto
import app.braid.mobile.data.requests.ModelSelectionDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.data.requests.toDto
import app.braid.mobile.domain.agents.AgentAccess
import app.braid.mobile.domain.agents.AgentInput
import app.braid.mobile.domain.agents.AgentTemplate
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.PersonAgents
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path

/**
 * `/api/ai/agents`, as mesmas rotas que o web usa. O corpo é um `JsonObject` para o `"model": null` (tirar o modelo próprio)
 * e o `"how": ""` não sumirem.
 */
interface PersonAgentsApi {
    @GET("api/ai/agents")
    suspend fun list(): PersonAgentsDto

    @POST("api/ai/agents")
    suspend fun create(
        @Body body: JsonObject,
    ): PersonAgentDto

    /** Só o que muda. */
    @PATCH("api/ai/agents/{agentId}")
    suspend fun update(
        @Path("agentId") agentId: String,
        @Body body: JsonObject,
    ): PersonAgentDto

    @DELETE("api/ai/agents/{agentId}")
    suspend fun remove(
        @Path("agentId") agentId: String,
    ): Response<Unit>
}

/** `personAgentsSchema` do `packages/contracts`. */
@Serializable
data class PersonAgentsDto(
    val router: RouterModelDto,
    val agents: List<PersonAgentDto>,
    val removed: List<RemovedAgentDto>,
    val examples: List<AgentTemplateDto>,
)

@Serializable
data class PersonAgentDto(
    val id: String,
    val kind: String,
    val origin: String? = null,
    val name: String,
    val icon: String,
    val `when`: String,
    val how: String,
    val access: String? = null,
    val features: List<String>? = null,
    val programs: List<String>? = null,
    val model: ModelSelectionDto? = null,
)

@Serializable
data class RemovedAgentDto(
    val origin: String,
    val kind: String,
    val name: String,
    val icon: String,
    val `when`: String,
    val how: String,
    val access: String? = null,
)

@Serializable
data class AgentTemplateDto(
    val name: String,
    val icon: String,
    val `when`: String,
    val how: String,
    val access: String? = null,
)

private fun kindOf(code: String) = PersonAgentKind.entries.firstOrNull { it.code == code }

private fun accessOf(code: String?) = AgentAccess.entries.firstOrNull { it.code == code }

/** Um tipo de agente que este app não conhece some da lista. */
internal fun PersonAgentDto.toDomain(): PersonAgent? {
    val kind = kindOf(kind) ?: return null
    return PersonAgent(id, kind, origin, name, icon, `when`, how, accessOf(access), features, programs, model?.toDomain())
}

internal fun PersonAgentsDto.toDomain() =
    PersonAgents(
        routerModel =
            router.model?.let { choice ->
                ModelProvider.fromCodeOrNull(choice.provider)?.let { ModelSelection(it, choice.model, ModelEffort.Medium) }
            },
        privateProviders = router.providers.mapNotNull(ModelProvider::fromCodeOrNull),
        agents = agents.mapNotNull { it.toDomain() },
        removed =
            removed.mapNotNull {
                val kind = kindOf(it.kind) ?: return@mapNotNull null
                AgentTemplate(it.name, it.icon, it.`when`, it.how, accessOf(it.access), it.origin, kind)
            },
        examples = examples.map { AgentTemplate(it.name, it.icon, it.`when`, it.how, accessOf(it.access)) },
    )

/** A escolha como ela vai no corpo; `null` explícito tira o modelo próprio. */
internal fun modelElement(model: ModelSelection?): JsonElement =
    model?.let { BraidJson.encodeToJsonElement(ModelSelectionDto.serializer(), it.toDto()) } ?: JsonNull

/** `null` explícito volta a liberar tudo. */
private fun listElement(values: List<String>?): JsonElement = values?.let { JsonArray(it.map(::JsonPrimitive)) } ?: JsonNull

internal fun AgentInput.toBody(): JsonObject =
    buildJsonObject {
        put("name", name)
        put("icon", icon)
        whenToUse?.let { put("when", it) }
        how?.let { put("how", it) }
        access?.let {
            put("access", it.code)
            put("features", listElement(features))
            put("programs", listElement(programs))
        }
        origin?.let { put("origin", it) }
        if (sendsModel) put("model", modelElement(model))
    }
