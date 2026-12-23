package app.braid.mobile.data.agents

import app.braid.mobile.data.providers.RouterModelDto
import app.braid.mobile.data.requests.ModelSelectionDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.PersonAgents
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.Path

/** `/api/ai/agents`, as mesmas rotas que o web usa. */
interface PersonAgentsApi {
    @GET("api/ai/agents")
    suspend fun list(): PersonAgentsDto

    /** Só o que muda. Um `JsonObject`, para o `"model": null` (tirar o modelo próprio) não sumir do corpo. */
    @PATCH("api/ai/agents/{agentId}")
    suspend fun update(
        @Path("agentId") agentId: String,
        @Body body: JsonObject,
    )
}

/** `personAgentsSchema` do `packages/contracts`; os removidos e os exemplos são das telas dos agentes. */
@Serializable
data class PersonAgentsDto(
    val router: RouterModelDto,
    val agents: List<PersonAgentDto>,
)

@Serializable
data class PersonAgentDto(
    val id: String,
    val kind: String,
    val origin: String? = null,
    val name: String,
    val icon: String,
    val `when`: String,
    val model: ModelSelectionDto? = null,
)

/** Um tipo de agente que este app não conhece some da lista. */
internal fun PersonAgentsDto.toDomain() =
    PersonAgents(
        routerModel =
            router.model?.let { choice ->
                ModelProvider.fromCodeOrNull(choice.provider)?.let { ModelSelection(it, choice.model, ModelEffort.Medium) }
            },
        privateProviders = router.providers.mapNotNull(ModelProvider::fromCodeOrNull),
        agents =
            agents.mapNotNull { agent ->
                val kind = PersonAgentKind.entries.firstOrNull { it.code == agent.kind } ?: return@mapNotNull null
                PersonAgent(agent.id, kind, agent.origin, agent.name, agent.icon, agent.`when`, agent.model?.toDomain())
            },
    )
