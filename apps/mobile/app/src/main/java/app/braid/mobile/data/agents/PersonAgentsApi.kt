package app.braid.mobile.data.agents

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.RouterModelDto
import app.braid.mobile.data.requests.ModelSelectionDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.data.requests.toDto
import app.braid.mobile.domain.agents.AgentAccess
import app.braid.mobile.domain.agents.AgentInput
import app.braid.mobile.domain.agents.AgentTemplate
import app.braid.mobile.domain.agents.AvailableSkill
import app.braid.mobile.domain.agents.AvailableSkills
import app.braid.mobile.domain.agents.InstalledSkill
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.PersonAgents
import app.braid.mobile.domain.agents.ReadableFile
import app.braid.mobile.domain.agents.SkillInstallation
import app.braid.mobile.domain.agents.SkillState
import app.braid.mobile.domain.agents.SkillText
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
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * `/api/ai/agents`, `/api/ai/skills` e `/api/ai/roles`, as mesmas rotas que o web usa. O corpo é um `JsonObject` para o `"model": null` (tirar o modelo próprio)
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

    @GET("api/ai/skills/available")
    suspend fun availableSkills(
        @Query("source") source: String,
    ): AvailableSkillsDto

    @POST("api/ai/skills")
    suspend fun installSkill(
        @Body body: InstallSkillDto,
    ): SkillInstallationDto

    @POST("api/ai/skills/created")
    suspend fun createSkill(
        @Body body: SkillTextDto,
    ): InstalledSkillDto

    @PUT("api/ai/skills/{skillId}")
    suspend fun updateSkill(
        @Path("skillId") skillId: String,
        @Body body: SkillTextDto,
    ): InstalledSkillDto

    @DELETE("api/ai/skills/{skillId}")
    suspend fun removeSkill(
        @Path("skillId") skillId: String,
    ): Response<Unit>

    @GET("api/ai/skills/{skillId}/files")
    suspend fun skillFiles(
        @Path("skillId") skillId: String,
    ): ReadableFilesDto

    @GET("api/ai/roles/{role}/files")
    suspend fun roleFiles(
        @Path("role") role: String,
    ): ReadableFilesDto
}

/** `personAgentsSchema` do `packages/contracts`. */
@Serializable
data class PersonAgentsDto(
    val router: RouterModelDto,
    val agents: List<PersonAgentDto>,
    val removed: List<RemovedAgentDto>,
    val examples: List<AgentTemplateDto>,
    val skills: List<InstalledSkillDto>,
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
    val skills: List<String>,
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

@Serializable
data class InstalledSkillDto(
    val id: String,
    val name: String,
    val description: String,
    val source: String,
    val url: String,
    val onlyWhenAsked: Boolean,
    val needsComputer: Boolean,
)

@Serializable
data class AvailableSkillsDto(
    val source: String,
    val commit: String,
    val skills: List<AvailableSkillDto>,
)

@Serializable
data class AvailableSkillDto(
    val path: String,
    val state: String,
    val name: String,
    val description: String,
    val url: String,
    val onlyWhenAsked: Boolean,
    val needsComputer: Boolean,
)

@Serializable
data class InstallSkillDto(
    val source: String,
    val commit: String,
    val path: String,
)

@Serializable
data class SkillInstallationDto(
    val skill: InstalledSkillDto,
    val skippedFiles: Int,
)

/** `skillTextInputSchema` do `packages/contracts`. */
@Serializable
data class SkillTextDto(
    val name: String,
    val description: String,
    val instructions: String,
)

/** `readableFilesSchema` do `packages/contracts`: a pasta inteira, com o arquivo principal primeiro. */
@Serializable
data class ReadableFilesDto(
    val files: List<ReadableFileDto>,
)

@Serializable
data class ReadableFileDto(
    val path: String,
    val content: String,
)

private fun kindOf(code: String) = PersonAgentKind.entries.firstOrNull { it.code == code }

private fun accessOf(code: String?) = AgentAccess.entries.firstOrNull { it.code == code }

/** Um tipo de agente que este app não conhece some da lista. */
internal fun PersonAgentDto.toDomain(): PersonAgent? {
    val kind = kindOf(kind) ?: return null
    return PersonAgent(id, kind, origin, name, icon, `when`, how, accessOf(access), features, skills, programs, model?.toDomain())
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
        skills = skills.map { it.toDomain() },
    )

internal fun InstalledSkillDto.toDomain() = InstalledSkill(id, name, description, source, url, onlyWhenAsked, needsComputer)

internal fun SkillText.toDto() = SkillTextDto(name, description, instructions)

internal fun ReadableFilesDto.toDomain() = files.map { ReadableFile(it.path, it.content) }

internal fun SkillInstallationDto.toDomain() = SkillInstallation(skill.toDomain(), skippedFiles)

/** Uma skill num estado que este app não conhece some da lista. */
internal fun AvailableSkillsDto.toDomain() =
    AvailableSkills(
        source,
        commit,
        skills.mapNotNull {
            val state = SkillState.entries.firstOrNull { state -> state.code == it.state } ?: return@mapNotNull null
            AvailableSkill(it.path, state, it.name, it.description, it.url, it.onlyWhenAsked, it.needsComputer)
        },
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
            put("skills", listElement(skills))
            put("programs", listElement(programs))
        }
        origin?.let { put("origin", it) }
        if (sendsModel) put("model", modelElement(model))
    }
