package app.braid.mobile.data.requests

import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.chat.ClaudeCommand
import app.braid.mobile.domain.chat.CommandAgent
import app.braid.mobile.domain.chat.PersonCommand
import app.braid.mobile.domain.chat.PersonCommandSource
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.AgentTrace
import app.braid.mobile.domain.request.AnswerTo
import app.braid.mobile.domain.request.CacheTtlKind
import app.braid.mobile.domain.request.CompanyModel
import app.braid.mobile.domain.request.EntityKind
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.LocalMachine
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelConnection
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.QueryTable
import app.braid.mobile.domain.request.RequestEntity
import app.braid.mobile.domain.request.RequestOperation
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.RequestScheduledTask
import app.braid.mobile.domain.request.RequestStep
import app.braid.mobile.domain.request.RequestTurn
import app.braid.mobile.domain.request.TraceEntry
import app.braid.mobile.domain.request.TraceField
import app.braid.mobile.domain.request.TraceKind
import app.braid.mobile.domain.request.TraceRunStatus
import app.braid.mobile.domain.request.TraceSection
import app.braid.mobile.domain.request.TraceStatus
import app.braid.mobile.domain.request.TurnAgent
import app.braid.mobile.domain.request.TurnCacheSummary
import app.braid.mobile.domain.request.TurnOption
import app.braid.mobile.domain.request.TurnResponder
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.TaskStatus
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.OffsetDateTime

/** `requestSchema` do `packages/contracts` (`GET /api/requests/{id}`): só o que o detalhe da tarefa de agente lê. */
@Serializable
data class RequestDto(
    val id: String,
    val kind: String,
    val route: String,
    val status: String,
    val title: String,
    val project: ProjectDto,
    /** A situação do pedido que terminou; ausente enquanto ele está aberto. */
    val situation: String? = null,
    /** O que o usuário escreveu ou falou. */
    val text: String? = null,
    val sessionId: String? = null,
    val createdAt: String,
    val updatedAt: String,
    val steps: List<RequestStepDto> = emptyList(),
    val entities: List<RequestEntityDto> = emptyList(),
    val errorCode: String? = null,
    val progress: String? = null,
    /** A resposta do agente quando o pedido termina (`done`). */
    val message: String? = null,
    val trace: RequestTraceDto? = null,
    /** O provedor, o modelo e o esforço escolhidos para o pedido; ausente quando ele não levou escolha. */
    val model: ModelSelectionDto? = null,
    /** Consumo, cache e economia acumulados no pedido. */
    val cache: TurnCacheSummaryDto? = null,
    /** Só na conversa (`kind: "chat"`): os turnos em ordem; o topo do pedido espelha o último. */
    val turns: List<RequestTurnDto> = emptyList(),
    /** Só na conversa (`kind: "chat"`): "Pular revisão"; ausente vale ligada. */
    val skipReview: Boolean? = null,
    /** Só na conversa (`kind: "chat"`): "Guardada"; ausente vale desligada. */
    val bookmarked: Boolean? = null,
    val scheduledTasks: List<RequestScheduledTaskDto> = emptyList(),
    /** Só na conversa: o turno que o topo do pedido espelha. */
    val turnId: String? = null,
    /** A pergunta do Roteador em que o topo parou: as respostas prontas (spec #509). */
    val options: List<TurnOptionDto> = emptyList(),
    val local: LocalResponderDto? = null,
    /** Só no chat local do modelo do computador (ADR 0093): o texto parcial do turno aberto; some quando ele termina. */
    val draft: String? = null,
    /** O computador que guarda o histórico da conversa `local-model`, e se ele está ligado (continuar pede que esteja). */
    val localMachine: LocalMachineDto? = null,
)

/** `localMachine` do pedido: o computador a quem pertence a conversa do modelo local. */
@Serializable
data class LocalMachineDto(
    val id: String,
    val name: String,
    val online: Boolean,
) {
    fun toDomain() = LocalMachine(id, name, online)
}

/** `PUT /api/requests/{id}/skip-review` com a escolha da conversa: `reviewed`, `bookmarked` ou `to_review`. */
@Serializable
data class ReviewChoiceBody(
    val choice: String,
)

/** A resposta do `PUT`: as flags e a escolha que ficaram, a situação (se o turno já terminou) e a frase que o agente lê; o app só olha o status. */
@Serializable
data class ConversationSkipReviewDto(
    val skipReview: Boolean,
    val bookmarked: Boolean = false,
    val choice: String = "",
    val situation: String? = null,
    val message: String = "",
)

/** Quem respondeu um turno (`TurnResponderDto`); o campo `hermes` que o servidor ainda manda não é lido. */
@Serializable
data class TurnResponderDto(
    val provider: String,
    val model: String? = null,
    val effort: String? = null,
)

/** `TurnAgentDto`: o agente da pessoa como era quando atendeu o turno. */
@Serializable
data class TurnAgentDto(
    val id: String,
    val name: String,
    val icon: String,
) {
    fun toDomain(): TurnAgent = TurnAgent(id, name, icon)
}

/** `turnOptionSchema`: uma resposta pronta da pergunta do Roteador; sem `agent`, quem atende é a Conversa. */
@Serializable
data class TurnOptionDto(
    val id: String,
    val text: String,
    val agent: TurnAgentDto? = null,
) {
    fun toDomain(): TurnOption = TurnOption(id, text, agent?.toDomain())
}

/** `answerToSchema`: a execução que perguntou e a opção tocada. */
@Serializable
data class AnswerToDto(
    val runId: String,
    val optionId: String,
)

/** `requestScheduledTaskSchema`; a lista some do contrato quando o pedido não criou nenhuma. */
@Serializable
data class RequestScheduledTaskDto(
    val id: String,
    val name: String,
    val awaitingActivation: Boolean,
) {
    fun toDomain(): RequestScheduledTask = RequestScheduledTask(id, name, awaitingActivation)
}

/** `requestTurnSchema`: um turno da conversa, com o que ele fez; o topo do pedido espelha o último. */
@Serializable
data class RequestTurnDto(
    val id: String,
    /** A execução de agente que rodou o turno (`AgentRunDto.id`): como a thread leva uma execução ao turno dela no chat. */
    val runId: String? = null,
    val route: String = "steps",
    val status: String = "completed",
    val text: String,
    val createdAt: String,
    /** Quando o turno terminou; ausente enquanto ele está aberto. */
    val finishedAt: String? = null,
    val steps: List<RequestStepDto> = emptyList(),
    val entities: List<RequestEntityDto> = emptyList(),
    val message: String? = null,
    val errorCode: String? = null,
    val progress: String? = null,
    val trace: RequestTraceDto? = null,
    val answeredBy: TurnResponderDto? = null,
    /** O agente da pessoa que atendeu; ausente quando foi a Conversa ou um destino do app. */
    val agent: TurnAgentDto? = null,
    /** Só no turno em que o Roteador perguntou (a pergunta está em `message`). */
    val options: List<TurnOptionDto> = emptyList(),
    /** Só no turno que nasceu de uma opção tocada: a pergunta que ele responde. */
    val answerTo: AnswerToDto? = null,
    val cache: TurnCacheSummaryDto? = null,
    val scheduledTasks: List<RequestScheduledTaskDto> = emptyList(),
    /** Só no turno aberto do modelo do computador: o texto parcial até agora. */
    val draft: String? = null,
    /** O produto abriu o turno depois da decisão nos pedidos (ADR 0095): o `text` não é mensagem da pessoa. */
    val continuation: Boolean = false,
)

@Serializable
data class TurnCacheSummaryDto(
    val rounds: Int,
    val inputTokens: Int,
    val uncachedInputTokens: Int,
    val outputTokens: Int,
    val cacheReadTokens: Int,
    val cacheWriteTokens: Int,
    val cacheWrite1hTokens: Int,
    val cachedTokens: Int,
    val hitRate: Double? = null,
    val costUsd: Double,
    val savingsUsd: Double? = null,
    val readSavingsUsd: Double? = null,
    val writePremiumUsd: Double? = null,
    val ttlSeconds: Int? = null,
    val expiresAt: String? = null,
    val ttlKind: String? = null,
)

@Serializable
data class RequestStepDto(
    val id: String,
    val agent: String,
    val label: String,
    val status: String,
    val result: QueryTableDto? = null,
)

@Serializable
data class QueryTableDto(
    val columns: List<String> = emptyList(),
    val rows: List<List<JsonElement>> = emptyList(),
    val truncated: Boolean = false,
)

@Serializable
data class RequestEntityDto(
    val kind: String,
    val id: String,
    val name: String,
    val artifactType: String? = null,
    val operation: String,
)

@Serializable
data class RequestTraceDto(
    val status: String = "running",
    val startedAt: String? = null,
    val durationMs: Double? = null,
    val fields: List<TraceFieldDto> = emptyList(),
    val entries: List<TraceEntryDto> = emptyList(),
    val local: LocalResponderDto? = null,
)

@Serializable
data class TraceFieldDto(
    val label: String,
    val value: String,
)

@Serializable
data class TraceSectionDto(
    val title: String,
    val text: String,
    val code: Boolean = false,
)

@Serializable
data class TraceEntryDto(
    val id: String,
    val kind: String,
    val label: String,
    val source: String? = null,
    val summary: String? = null,
    val status: String = "pending",
    val startedAt: String? = null,
    val durationMs: Double? = null,
    val fields: List<TraceFieldDto> = emptyList(),
    val sections: List<TraceSectionDto> = emptyList(),
    val raw: JsonElement? = null,
)

/** `POST /api/requests`: o texto, a sessão que ele continua (a primeira mensagem do chat não tem) e o id estável da mensagem. */
@Serializable
data class StartRequestBody(
    val userId: String,
    val text: String,
    val sessionId: String? = null,
    val clientMessageId: String,
    /** A tela de onde o pedido vem (o chat manda a Agenda). */
    val context: ScreenContextDto? = null,
    /** A escolha que o campo do chat mostra; ausente, vale o modelo do servidor. */
    val model: ModelSelectionDto? = null,
    /** A opção tocada de uma pergunta do Roteador; o texto é o dela e a sessão é a conversa que perguntou. */
    val answerTo: AnswerToDto? = null,
    /** A pessoa leu o aviso de dado sensível e enviou mesmo assim. Nulo não vai no corpo. */
    val allowSensitive: Boolean? = null,
)

@Serializable
data class ScreenContextDto(
    val screen: String,
)

/** `POST /api/requests/edit`: o tipo e o id da entidade aberta; o servidor confere o tipo com a entidade de verdade. */
@Serializable
data class StartEditBody(
    val userId: String,
    val text: String,
    val entityType: String,
    val entityId: String,
    /** A escolha que o campo do detalhe mostra; ausente, vale o modelo do servidor. */
    val model: ModelSelectionDto? = null,
)

/** `POST /api/requests/model`: o texto, a sessão, o id da mensagem e a escolha do modelo. */
@Serializable
data class StartModelBody(
    val userId: String,
    val text: String,
    val sessionId: String? = null,
    val clientMessageId: String,
    val model: ModelSelectionDto,
    /** A pessoa leu o aviso de dado sensível e enviou mesmo assim. Nulo não vai no corpo. */
    val allowSensitive: Boolean? = null,
)

/** `ModelSelection` do contrato: o provedor, o id do modelo no provedor e o esforço. */
@Serializable
data class ModelSelectionDto(
    val provider: String,
    val model: String,
    val effort: String,
    /** O Modo rápido e o Ultracode; ausentes no fio quando desligados. */
    val fast: Boolean? = null,
    val ultracode: Boolean? = null,
)

/** `modelOptionsSchema` (`GET /api/requests/model/options`). */
@Serializable
data class ModelOptionsDto(
    val default: ModelSelectionDto,
    /** O padrão gravado da pessoa quando não dá para usá-lo agora; o app o usa no lugar de [default] (spec #434). */
    val unavailableDefault: ModelSelectionDto? = null,
    /** O uso grátis da pessoa (spec #436), quando o ambiente o tem. */
    val free: FreeUsageDto? = null,
    /** Os mesmos modelos agrupados por empresa, com as conexões (spec #509). */
    val companies: List<ModelCompanyDto> = emptyList(),
)

@Serializable
data class ModelCompanyDto(
    val id: String,
    val name: String,
    val models: List<CompanyModelDto> = emptyList(),
)

@Serializable
data class CompanyModelDto(
    val id: String,
    val name: String,
    val connections: List<ModelConnectionDto> = emptyList(),
)

@Serializable
data class ModelConnectionDto(
    val provider: String,
    val name: String,
    val model: String,
    val efforts: List<String> = emptyList(),
    val fast: Boolean = false,
    val ultracode: Boolean = false,
    /** Só no fio quando é o caso. */
    val providerDefault: Boolean = false,
)

/**
 * `freeUsageSchema` (`GET /api/ai/free-usage`): um objeto só, com o `status` (`off`, `limited` ou `unlimited`) e os campos de
 * cada um. Um status que este app não conhece vale como sem uso grátis.
 */
@Serializable
data class FreeUsageDto(
    val status: String,
    val model: String? = null,
    val used: Int? = null,
    val limit: Int? = null,
    val remaining: Int? = null,
)

/** `claudeCommandsSchema` (`GET /api/requests/model/claude-code/commands`). */
@Serializable
data class ClaudeCommandsDto(
    val commands: List<ClaudeCommandDto> = emptyList(),
)

@Serializable
data class ClaudeCommandDto(
    val name: String,
    val description: String = "",
    val argumentHint: String = "",
    val aliases: List<String> = emptyList(),
    /** `builtin` ou `custom`; o app não os distingue. */
    val source: String = "custom",
)

fun ClaudeCommandDto.toDomain() = ClaudeCommand(name, description, argumentHint, aliases)

/** `personChatCommandsSchema` (`GET /api/requests/commands`). */
@Serializable
data class PersonCommandsDto(
    val commands: List<PersonCommandDto> = emptyList(),
)

@Serializable
data class PersonCommandDto(
    val name: String,
    val aliases: List<String> = emptyList(),
    val source: String,
    val label: String,
    val description: String = "",
    val argumentHint: String = "",
    val agents: List<CommandAgentDto> = emptyList(),
)

@Serializable
data class CommandAgentDto(
    val id: String,
    val name: String,
    val icon: String,
)

/** Nulo quando o comando é de um tipo que este app não conhece: ele não aparece. */
fun PersonCommandDto.toDomain(): PersonCommand? {
    val source = PersonCommandSource.entries.firstOrNull { it.code == source } ?: return null
    return PersonCommand(name, aliases, source, label, description, argumentHint, agents.map { CommandAgent(it.id, it.name, it.icon) })
}

@Serializable
data class StartRequestResponseDto(
    val requestId: String,
)

private fun instantOf(value: String): Instant = OffsetDateTime.parse(value).toInstant()

private fun instantOrNull(value: String): Instant? = runCatching { instantOf(value) }.getOrNull()

private val RawJson =
    Json {
        prettyPrint = true
        prettyPrintIndent = "  "
        explicitNulls = false
    }

fun RequestDto.toDomain(): AgentRequest =
    AgentRequest(
        id = id,
        kind = TaskKind.fromCode(kind),
        status = TaskStatus.fromCode(status),
        title = title,
        sessionId = sessionId,
        createdAt = instantOf(createdAt),
        updatedAt = instantOf(updatedAt),
        progress = progress,
        message = message,
        errorCode = errorCode,
        steps = steps.map { RequestStep(it.id, it.agent, it.label, TaskStatus.fromCode(it.status), it.result?.toDomain()) },
        scheduledTasks = scheduledTasks.map { it.toDomain() },
        entities = entities.map { it.toDomain() },
        // Um tipo de entrada que este app não conhece some da lista em vez de derrubar o pedido.
        entries = trace?.entries.orEmpty().mapNotNull { it.toDomain() },
        route = RequestRoute.fromCode(route),
        text = text,
        trace = trace?.toDomain(),
        model = model?.toDomain(),
        cache = cache?.toDomain(),
        project = project.toDomain(),
        situation = TaskSituation.fromCode(situation),
        turns = turns.map { it.toDomain() },
        turnId = turnId,
        options = options.map { it.toDomain() },
        skipReview = skipReview != false,
        bookmarked = bookmarked == true,
        local = local?.toDomain(),
        draft = draft,
        localMachine = localMachine?.toDomain(),
    )

fun ModelSelection.toDto() = ModelSelectionDto(provider.code, model, effort.code, fast.takeIf { it }, ultracode.takeIf { it })

/** Um esforço que este app não conhece some (a seleção inteira, `null`) em vez de derrubar o pedido; o provedor é texto livre. */
fun ModelSelectionDto.toDomain(): ModelSelection? {
    val provider = ModelProvider.fromCodeOrNull(provider) ?: return null
    val effort = ModelEffort.fromCodeOrNull(effort) ?: return null
    return ModelSelection(provider, model, effort, fast == true, ultracode == true)
}

/**
 * As opções do servidor; um esforço que este app não conhece some da conexão. O padrão é o `unavailableDefault`, quando o
 * servidor o manda: a escolha da pessoa vale mesmo sem a chave, e o erro dela chega no pedido. Sem padrão legível, `null`.
 */
fun ModelOptionsDto.toDomain(): ModelOptions? {
    val default = (unavailableDefault ?: default).toDomain() ?: return null
    return ModelOptions(companies.map { it.toDomain() }, default, free?.toDomain())
}

fun ModelCompanyDto.toDomain() =
    ModelCompany(id, name, models.map { model -> CompanyModel(model.id, model.name, model.connections.mapNotNull { it.toDomain() }) })

private fun ModelConnectionDto.toDomain(): ModelConnection? {
    val provider = ModelProvider.fromCodeOrNull(provider) ?: return null
    return ModelConnection(provider, name, model, efforts.mapNotNull(ModelEffort::fromCodeOrNull), fast, ultracode, providerDefault)
}

/** O uso grátis lido do corpo; `limited` sem os números, ou um status desconhecido, valem como sem uso grátis. */
fun FreeUsageDto.toDomain(): FreeUsage =
    when (status) {
        "unlimited" -> model?.let { FreeUsage.Unlimited(it) } ?: FreeUsage.Off
        "limited" ->
            if (model != null && used != null && limit != null && remaining != null) {
                FreeUsage.Limited(model, used, limit, remaining)
            } else {
                FreeUsage.Off
            }
        else -> FreeUsage.Off
    }

/** `String(cell)` do web, e o JSON para objetos; a célula nula fica vazia. */
private fun cellText(cell: JsonElement): String =
    when (cell) {
        is JsonNull -> ""
        is JsonPrimitive -> cell.content
        else -> cell.toString()
    }

private fun QueryTableDto.toDomain() = QueryTable(columns, rows.map { row -> row.map(::cellText) }, truncated)

private fun RequestTraceDto.toDomain() =
    AgentTrace(
        status =
            when (status) {
                "done" -> TraceRunStatus.Done
                "failed" -> TraceRunStatus.Failed
                else -> TraceRunStatus.Running
            },
        startedAt = startedAt?.let(::instantOrNull),
        durationMs = durationMs,
        local = local?.toDomain(),
        fields = fields.map { TraceField(it.label, it.value) },
        entries = entries.mapNotNull { it.toDomain() },
    )

private fun RequestTurnDto.toDomain() =
    RequestTurn(
        id = id,
        runId = runId,
        text = text,
        createdAt = instantOf(createdAt),
        finishedAt = finishedAt?.let(::instantOrNull),
        route = RequestRoute.fromCode(route),
        status = TaskStatus.fromCode(status),
        steps = steps.map { RequestStep(it.id, it.agent, it.label, TaskStatus.fromCode(it.status), it.result?.toDomain()) },
        scheduledTasks = scheduledTasks.map { it.toDomain() },
        entities = entities.map { it.toDomain() },
        message = message,
        errorCode = errorCode,
        progress = progress,
        trace = trace?.toDomain(),
        // Um esforço que este app não conhece só some do rodapé: quem respondeu continua dito.
        answeredBy =
            answeredBy?.let { by ->
                ModelProvider.fromCodeOrNull(by.provider)?.let { TurnResponder(it, by.model, ModelEffort.fromCodeOrNull(by.effort)) }
            },
        agent = agent?.toDomain(),
        options = options.map { it.toDomain() },
        answerTo = answerTo?.let { AnswerTo(it.runId, it.optionId) },
        cache = cache?.toDomain(),
        draft = draft,
        continuation = continuation,
    )

fun TurnCacheSummaryDto.toDomain(): TurnCacheSummary =
    TurnCacheSummary(
        rounds = rounds,
        inputTokens = inputTokens,
        uncachedInputTokens = uncachedInputTokens,
        outputTokens = outputTokens,
        cacheReadTokens = cacheReadTokens,
        cacheWriteTokens = cacheWriteTokens,
        cacheWrite1hTokens = cacheWrite1hTokens,
        cachedTokens = cachedTokens,
        hitRate = hitRate,
        costUsd = costUsd,
        savingsUsd = savingsUsd,
        readSavingsUsd = readSavingsUsd,
        writePremiumUsd = writePremiumUsd,
        ttlSeconds = ttlSeconds,
        expiresAt = expiresAt,
        ttlKind = CacheTtlKind.fromCodeOrNull(ttlKind),
    )

private fun RequestEntityDto.toDomain() =
    RequestEntity(
        kind = if (kind == "task") EntityKind.Task else EntityKind.Artifact,
        id = id,
        name = name,
        artifactType = artifactType?.let(ArtifactType::fromCode),
        operation = RequestOperation.fromCode(operation),
    )

private fun TraceEntryDto.toDomain(): TraceEntry? {
    val traceKind = TraceKind.fromCodeOrNull(kind) ?: return null
    return TraceEntry(
        id = id,
        kind = traceKind,
        label = label,
        source = source,
        summary = summary,
        // Uma data que não se lê some da linha do tempo, como no web, em vez de derrubar o pedido.
        startedAt = startedAt?.let(::instantOrNull),
        status = TraceStatus.fromCode(status),
        durationMs = durationMs,
        fields = fields.map { TraceField(it.label, it.value) },
        sections = sections.map { TraceSection(it.title, it.text, it.code) },
        rawJson = RawJson.encodeToString(JsonElement.serializer(), raw ?: RawJson.encodeToJsonElement(TraceEntryDto.serializer(), this)),
    )
}
