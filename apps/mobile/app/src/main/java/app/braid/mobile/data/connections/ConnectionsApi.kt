package app.braid.mobile.data.connections

import app.braid.mobile.domain.connections.ChatSupport
import app.braid.mobile.domain.connections.ChatSupportStatus
import app.braid.mobile.domain.connections.Connection
import app.braid.mobile.domain.connections.ConnectionStart
import app.braid.mobile.domain.connections.ConnectionStatus
import app.braid.mobile.domain.connections.ConnectionsOverview
import app.braid.mobile.domain.connections.GuideCapability
import app.braid.mobile.domain.connections.GuideContent
import app.braid.mobile.domain.connections.GuideExample
import app.braid.mobile.domain.connections.GuideState
import app.braid.mobile.domain.connections.GuideStatus
import app.braid.mobile.domain.connections.ServiceKeyField
import app.braid.mobile.domain.connections.ServiceKeyForm
import app.braid.mobile.domain.connections.ToolAccess
import app.braid.mobile.domain.connections.ToolParam
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.connections.ToolkitDetail
import app.braid.mobile.domain.connections.ToolkitDocLinks
import app.braid.mobile.domain.connections.ToolkitTool
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** `/api/ai/connections`, as mesmas rotas que o web usa. */
interface ConnectionsApi {
    @GET("api/ai/connections")
    suspend fun list(): ConnectionsDto

    /** O catálogo; sem o Composio configurado a API responde 404. */
    @GET("api/ai/connections/toolkits")
    suspend fun toolkits(
        @Query("query") query: String,
    ): List<ToolkitDto>

    /** Detalhe completo de um serviço, suas contas, links oficiais, ferramentas e guia inicial. */
    @GET("api/ai/connections/toolkits/{slug}")
    suspend fun detail(
        @Path("slug") slug: String,
    ): ToolkitDetailDto

    /** Solicita regeneração idempotente do guia inicial de um serviço. */
    @POST("api/ai/connections/toolkits/{slug}/guide/refresh")
    suspend fun refreshGuide(
        @Path("slug") slug: String,
    ): ToolkitGuideStateDto

    /** O corpo é `{ toolkit }`, mais `credentials` num serviço sem login: o app não manda `callbackUrl` (opcional no contrato). */
    @POST("api/ai/connections")
    suspend fun start(
        @Body body: JsonObject,
    ): StartConnectionDto

    /** Responde 204. */
    @DELETE("api/ai/connections/{id}")
    suspend fun disconnect(
        @Path("id") id: String,
    )
}

/** `composioToolkitSchema` do `packages/contracts`. */
@Serializable
data class ToolkitDto(
    val slug: String,
    val name: String,
    val logo: String? = null,
    val description: String? = null,
)

/** `composioConnectionSchema`; `status` é um de `ACTIVE`, `EXPIRED`, `FAILED` e `INACTIVE`. */
@Serializable
data class ConnectionDto(
    val id: String,
    val toolkit: ToolkitDto,
    val status: String,
    val alias: String? = null,
    val createdAt: String? = null,
)

/** `composioConnectionsSchema`. */
@Serializable
data class ConnectionsDto(
    val configured: Boolean,
    val connections: List<ConnectionDto> = emptyList(),
)

/** `composioKeyFieldSchema`. */
@Serializable
data class ServiceKeyFieldDto(
    val name: String,
    val label: String,
    val description: String? = null,
    val required: Boolean,
    val secret: Boolean,
    val defaultValue: String? = null,
)

/** `composioKeyFormSchema`. */
@Serializable
data class ServiceKeyFormDto(
    val fields: List<ServiceKeyFieldDto>,
    val helpUrl: String? = null,
)

/** `startComposioConnectionResultSchema`: `kind` é `login` (com `redirectUrl`), `key` (com `form`) ou `connected`. */
@Serializable
data class StartConnectionDto(
    val kind: String,
    val redirectUrl: String? = null,
    val form: ServiceKeyFormDto? = null,
)

/** `composioToolkitDocLinksSchema`. */
@Serializable
data class ToolkitDocLinksDto(
    val composioMcpUrl: String,
    val composioToolkitUrl: String,
    val serviceAppUrl: String? = null,
)

/** `composioToolParamSchema`. */
@Serializable
data class ToolParamDto(
    val name: String,
    val type: String,
    val required: Boolean,
    val description: String? = null,
)

/** `composioToolSchema`. */
@Serializable
data class ToolkitToolDto(
    val slug: String,
    val name: String,
    val description: String,
    val access: String,
    val enabledInChat: Boolean,
    val params: List<ToolParamDto> = emptyList(),
)

/** `composioToolkitGuideCapabilitySchema`. */
@Serializable
data class ToolkitGuideCapabilityDto(
    val group: String,
    val access: String,
    @SerialName("accessNote")
    val accessHint: String? = null,
    val items: List<String> = emptyList(),
)

/** `composioToolkitGuideExampleSchema`. */
@Serializable
data class ToolkitGuideExampleDto(
    val command: String? = null,
    val prompt: String,
)

/** `composioToolkitGuideContentSchema`. */
@Serializable
data class ToolkitGuideContentDto(
    val overview: String,
    val capabilities: List<ToolkitGuideCapabilityDto> = emptyList(),
    val examples: List<ToolkitGuideExampleDto> = emptyList(),
    val caveats: List<String> = emptyList(),
    val officialMcpDocUrl: String,
)

/** `composioToolkitGuideStateSchema`. */
@Serializable
data class ToolkitGuideStateDto(
    val status: String,
    val content: ToolkitGuideContentDto? = null,
    val toolCount: Int? = null,
    val generatedAt: String? = null,
    val error: String? = null,
    val refreshAvailableAt: String? = null,
)

/** `composioToolkitChatSupportSchema`. */
@Serializable
data class ToolkitChatSupportDto(
    val status: String,
    val command: String? = null,
    val label: String,
)

/** `composioToolkitDetailSchema`. */
@Serializable
data class ToolkitDetailDto(
    val slug: String,
    val name: String,
    val logo: String? = null,
    val description: String? = null,
    val categories: List<String> = emptyList(),
    val authSchemes: List<String> = emptyList(),
    val toolsCount: Int? = null,
    val docs: ToolkitDocLinksDto,
    val keyForm: ServiceKeyFormDto? = null,
    val accounts: List<ConnectionDto> = emptyList(),
    val chatSupport: ToolkitChatSupportDto,
    val tools: List<ToolkitToolDto> = emptyList(),
    val guide: ToolkitGuideStateDto,
)

internal fun ToolkitDto.toDomain() = Toolkit(slug = slug, name = name, logo = logo, description = description)

/** Uma situação que o app não conhece pede reconectar, como as de erro. */
internal fun String.toConnectionStatus(): ConnectionStatus =
    when (this) {
        "ACTIVE" -> ConnectionStatus.Active
        "EXPIRED" -> ConnectionStatus.Expired
        "FAILED" -> ConnectionStatus.Failed
        else -> ConnectionStatus.Inactive
    }

internal fun String.toToolAccess(): ToolAccess =
    when (this) {
        "write" -> ToolAccess.Write
        "send" -> ToolAccess.Send
        else -> ToolAccess.Read
    }

internal fun String.toGuideStatus(): GuideStatus =
    when (this) {
        "generating" -> GuideStatus.Generating
        "ready" -> GuideStatus.Ready
        "failed" -> GuideStatus.Failed
        else -> GuideStatus.Unavailable
    }

internal fun String.toChatSupportStatus(): ChatSupportStatus =
    when (this) {
        "enabled" -> ChatSupportStatus.Enabled
        else -> ChatSupportStatus.Planned
    }

internal fun ConnectionDto.toDomain() =
    Connection(id = id, toolkit = toolkit.toDomain(), status = status.toConnectionStatus(), alias = alias)

internal fun ConnectionsDto.toDomain() =
    ConnectionsOverview(configured = configured, connections = connections.map(ConnectionDto::toDomain))

internal fun ToolkitDocLinksDto.toDomain() =
    ToolkitDocLinks(composioMcpUrl = composioMcpUrl, composioToolkitUrl = composioToolkitUrl, serviceAppUrl = serviceAppUrl)

internal fun ServiceKeyFieldDto.toDomain() =
    ServiceKeyField(
        name = name,
        label = label,
        description = description,
        required = required,
        secret = secret,
        defaultValue = defaultValue,
    )

internal fun ServiceKeyFormDto.toDomain() = ServiceKeyForm(fields = fields.map(ServiceKeyFieldDto::toDomain), helpUrl = helpUrl)

/** Nulo quando a resposta não diz o que fazer em seguida. */
internal fun StartConnectionDto.toDomain(): ConnectionStart? =
    when (kind) {
        "login" -> redirectUrl?.let(ConnectionStart::Login)
        "key" -> form?.let { ConnectionStart.AskKey(it.toDomain()) }
        else -> null
    }

internal fun ToolParamDto.toDomain() = ToolParam(name = name, type = type, required = required, description = description)

internal fun ToolkitToolDto.toDomain() =
    ToolkitTool(
        slug = slug,
        name = name,
        description = description,
        access = access.toToolAccess(),
        enabledInChat = enabledInChat,
        params = params.map(ToolParamDto::toDomain),
    )

internal fun ToolkitGuideCapabilityDto.toDomain() =
    GuideCapability(group = group, access = access.toToolAccess(), accessHint = accessHint, items = items)

internal fun ToolkitGuideExampleDto.toDomain() = GuideExample(command = command, prompt = prompt)

internal fun ToolkitGuideContentDto.toDomain() =
    GuideContent(
        overview = overview,
        capabilities = capabilities.map(ToolkitGuideCapabilityDto::toDomain),
        examples = examples.map(ToolkitGuideExampleDto::toDomain),
        caveats = caveats,
        officialMcpDocUrl = officialMcpDocUrl,
    )

internal fun ToolkitGuideStateDto.toDomain() =
    GuideState(
        status = status.toGuideStatus(),
        content = content?.toDomain(),
        toolCount = toolCount,
        generatedAt = generatedAt,
        error = error,
        refreshAvailableAt = refreshAvailableAt,
    )

internal fun ToolkitChatSupportDto.toDomain() = ChatSupport(status = status.toChatSupportStatus(), command = command, label = label)

internal fun ToolkitDetailDto.toDomain() =
    ToolkitDetail(
        slug = slug,
        name = name,
        logo = logo,
        description = description,
        categories = categories,
        authSchemes = authSchemes,
        toolsCount = toolsCount,
        docs = docs.toDomain(),
        keyForm = keyForm?.toDomain(),
        accounts = accounts.map(ConnectionDto::toDomain),
        chatSupport = chatSupport.toDomain(),
        tools = tools.map(ToolkitToolDto::toDomain),
        guide = guide.toDomain(),
    )
