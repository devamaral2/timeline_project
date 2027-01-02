package app.braid.mobile.domain.agents

import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.chat.findChoice
import app.braid.mobile.domain.chat.isRestricted
import app.braid.mobile.domain.request.MODEL_KEY_MISSING_CODE
import app.braid.mobile.domain.request.MODEL_RETIRED_CODE
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import java.text.Normalizer
import java.util.Locale

/*
 * As regras da ficha de um agente (spec #509), as de `lib/person-agents/form.ts` e de `@repo/contracts` (person-agents),
 * conferidas pelas fixtures `person-agent-rules`: o nome, o rascunho, o que um exemplo preenche, o que vai no pedido, o que
 * impede de salvar e em que campo cada recusa aparece.
 */

/** Limites em pontos de código (um emoji vale um). */
const val MAX_AGENT_NAME = 30
const val MAX_AGENT_WHEN = 200
const val MAX_AGENT_HOW = 2000

/** Os nomes que são do app: a própria conversa e o Roteador. */
val RESERVED_AGENT_NAMES = listOf("Conversa", "Roteador")

/** O `\s` do JavaScript, que o regex da JVM e o do Android não cobrem igual. */
internal val SPACES = Regex("[\\t\\n\\u000B\\f\\r\\p{Z}\\uFEFF]+")
private val CONTROLS = Regex("\\p{Cc}")
private val INVISIBLE = Regex("[\\p{M}\\p{Cf}]")

private fun isSpace(char: Char): Boolean = char in "\t\n\u000B\u000C\r\uFEFF" || Character.isSpaceChar(char)

/** O `trim` do JavaScript. */
internal fun String.trimmed(): String = trim(::isSpace)

private fun String.codePointLength(): Int = codePointCount(0, length)

/** Uma linha só: sem quebras, espaços repetidos nem nas pontas. */
internal fun oneLine(text: String): String = text.replace(SPACES, " ").replace(CONTROLS, "").trimmed()

/** O nome como fica guardado: sem espaços nas pontas nem repetidos, e cada letra acentuada num ponto de código só. */
fun personAgentName(raw: String): String = oneLine(Normalizer.normalize(raw, Normalizer.Form.NFC))

/** Dois nomes com a mesma chave são o mesmo: caixa, acento, espaços das pontas e caracteres invisíveis não contam. */
fun personAgentNameKey(name: String): String =
    Normalizer
        .normalize(personAgentName(name), Normalizer.Form.NFD)
        .replace(INVISIBLE, "")
        .trimmed()
        .lowercase(Locale.ROOT)

/** O que a pessoa digitou, cortado no limite em pontos de código. */
fun limitName(value: String): String =
    if (value.codePointLength() <= MAX_AGENT_NAME) value else value.substring(0, value.offsetByCodePoints(0, MAX_AGENT_NAME))

data class AgentDraft(
    val kind: PersonAgentKind,
    /** Qual dos prontos volta ao salvar um agente novo. */
    val origin: String?,
    val name: String,
    val icon: String,
    val whenToUse: String,
    val how: String,
    val access: AgentAccess,
    /** `null`: tudo o que o acesso oferece. */
    val features: List<String>?,
    /** Os ids das skills instaladas que ele usa (ADR 0097). */
    val skills: List<String>,
    /** `null`: qualquer programa. */
    val programs: List<String>?,
    /** O nome de programa que está sendo escrito; salvar com ele o acrescenta. */
    val typedProgram: String,
    val model: ModelSelection?,
    /** A pessoa escolheu um modelo nesta ficha; sem isso, salvar não mexe no modelo guardado. */
    val modelChanged: Boolean,
)

val NEW_DRAFT =
    AgentDraft(
        kind = PersonAgentKind.Receiver,
        origin = null,
        name = "",
        icon = "lightbulb",
        whenToUse = "",
        how = "",
        access = AgentAccess.AppOnly,
        features = null,
        skills = emptyList(),
        programs = null,
        typedProgram = "",
        model = null,
        modelChanged = false,
    )

fun agentDraft(agent: PersonAgent): AgentDraft =
    AgentDraft(
        kind = agent.kind,
        origin = agent.origin,
        name = agent.name,
        icon = agent.icon,
        whenToUse = agent.whenToUse,
        how = agent.how,
        access = agent.access ?: AgentAccess.AppOnly,
        features = agent.features,
        skills = agent.skills,
        programs = agent.programs,
        typedProgram = "",
        model = agent.model,
        modelChanged = false,
    )

private fun takesModel(
    kind: PersonAgentKind,
    model: ModelSelection,
    privateProviders: List<ModelProvider>,
): Boolean =
    if (kind == PersonAgentKind.Checker) {
        model.provider in privateProviders
    } else {
        !(kind == PersonAgentKind.Helper && model.provider == ModelProvider.ClaudeCode)
    }

/** Um exemplo ou um pronto removido sobrescreve a ficha; o modelo já escolhido fica, se o tipo novo o aceita. */
fun withTemplate(
    draft: AgentDraft,
    template: AgentTemplate,
    privateProviders: List<ModelProvider>,
): AgentDraft =
    draft.copy(
        name = template.name,
        icon = template.icon,
        whenToUse = template.whenToUse,
        how = template.how,
        access = template.access ?: AgentAccess.AppOnly,
        features = null,
        skills = emptyList(),
        programs = null,
        typedProgram = "",
        kind = template.kind,
        origin = template.origin,
        model = draft.model?.takeIf { takesModel(template.kind, it, privateProviders) },
    )

/** A ordem dos campos na ficha: o foco vai ao primeiro com erro. */
enum class AgentField { Name, When, How, Program, Model, Form }

/** Os códigos da recusa de criar ou editar, com o campo e o texto (`PERSON_AGENT_ERROR_MESSAGES`). */
val AGENT_ERRORS: Map<String, Pair<AgentField, String>> =
    mapOf(
        "agent_name_required" to (AgentField.Name to "Dê um nome ao agente."),
        "agent_name_too_long" to (AgentField.Name to "O nome tem no máximo $MAX_AGENT_NAME caracteres."),
        "agent_name_taken" to (AgentField.Name to "Já existe um agente com esse nome."),
        "agent_when_required" to (AgentField.When to "Diga quando usar, para o roteador saber escolher."),
        "agent_when_too_long" to (AgentField.When to "\"Quando usar\" tem no máximo $MAX_AGENT_WHEN caracteres."),
        "agent_how_too_long" to (AgentField.How to "\"Como trabalhar\" tem no máximo 2.000 caracteres."),
        "agent_limit_reached" to (AgentField.Form to "Você já tem 30 agentes que recebem pedidos, o máximo permitido."),
        "agent_origin_in_use" to (AgentField.Form to "Este agente já está na sua lista."),
    )

/** As recusas do modelo escolhido na ficha, ditas ao lado dele. */
val MODEL_REFUSALS: Map<String, String> =
    mapOf(
        MODEL_KEY_MISSING_CODE to "Falta a chave deste modelo. Ligue o serviço em Provedores ou escolha outro.",
        "model_key_refused" to "O serviço recusou a sua chave. Salve outra em Provedores ou escolha outro modelo.",
        MODEL_RETIRED_CODE to "Este modelo não está disponível. Escolha outro.",
        "model_privacy_unsupported" to "Por privacidade, o Verificador só aceita modelos pelo OpenRouter. Escolha outro.",
        "invalid_input" to "Este modelo não aceita essa escolha. Escolha outro.",
    )

private fun message(code: String): String = AGENT_ERRORS.getValue(code).second

/** O que impede de salvar, antes de perguntar ao servidor; [agentId] é o agente em edição. */
fun draftErrors(
    draft: AgentDraft,
    agentId: String?,
    agents: List<PersonAgent>,
): Map<AgentField, String> =
    buildMap {
        val key = personAgentNameKey(draft.name)
        val others = RESERVED_AGENT_NAMES + agents.filter { it.id != agentId }.map { it.name }
        when {
            key.isEmpty() -> put(AgentField.Name, message("agent_name_required"))
            personAgentName(draft.name).codePointLength() > MAX_AGENT_NAME -> put(AgentField.Name, message("agent_name_too_long"))
            others.any { personAgentNameKey(it) == key } -> put(AgentField.Name, message("agent_name_taken"))
        }
        if (draft.kind == PersonAgentKind.Receiver) {
            val whenToUse = draft.whenToUse.trimmed()
            if (whenToUse.isEmpty()) {
                put(AgentField.When, message("agent_when_required"))
            } else if (whenToUse.codePointLength() > MAX_AGENT_WHEN) {
                put(AgentField.When, message("agent_when_too_long"))
            }
            programError(draft)?.let { put(AgentField.Program, it) }
        }
        if (draft.kind != PersonAgentKind.Checker && draft.how.trimmed().codePointLength() > MAX_AGENT_HOW) {
            put(AgentField.How, message("agent_how_too_long"))
        }
    }

/** O corpo de um `POST` ou de um `PATCH`: só os campos que o tipo do agente tem ([features], [skills] e [programs] vão junto de [access], mesmo nulos). */
data class AgentInput(
    val name: String,
    val icon: String,
    val whenToUse: String?,
    val how: String?,
    val access: AgentAccess?,
    val features: List<String>?,
    val skills: List<String>,
    val programs: List<String>?,
    val origin: String? = null,
    val model: ModelSelection? = null,
    /** O corpo leva `model`, mesmo nulo (voltar a seguir a conversa). */
    val sendsModel: Boolean = false,
)

/** O programa que ficou escrito no campo entra na lista. */
private fun fields(form: AgentDraft): AgentInput {
    val draft = withTypedProgram(form)
    val receiver = draft.kind == PersonAgentKind.Receiver
    return AgentInput(
        name = draft.name.trimmed(),
        icon = draft.icon,
        whenToUse = draft.whenToUse.trimmed().takeIf { receiver },
        how = draft.how.trimmed().takeIf { draft.kind != PersonAgentKind.Checker },
        access = draft.access.takeIf { receiver },
        features = draft.features.takeIf { receiver },
        skills = draft.skills,
        programs = draft.programs.takeIf { receiver },
    )
}

fun createInput(draft: AgentDraft): AgentInput =
    fields(draft).copy(origin = draft.origin, model = draft.model, sendsModel = draft.model != null)

fun updateInput(draft: AgentDraft): AgentInput =
    fields(draft).copy(model = draft.model.takeIf { draft.modelChanged }, sendsModel = draft.modelChanged)

data class AgentRefusal(
    val field: AgentField,
    val text: String,
)

/** A recusa do servidor no campo que a causou; `null` quando o código não diz qual é. */
fun refusalOf(code: String?): AgentRefusal? {
    if (code == null) return null
    AGENT_ERRORS[code]?.let { (field, text) -> return AgentRefusal(field, text) }
    return MODEL_REFUSALS[code]?.let { AgentRefusal(AgentField.Model, it) }
}

data class ModelSummary(
    val name: String,
    /** A conexão ("Anthropic"), quando as opções a conhecem. */
    val via: String? = null,
    /** A empresa do logo, quando as opções a conhecem. */
    val company: String? = null,
    /** De quem é o logo sem a empresa; `null` sem modelo próprio, que não tem logo. */
    val provider: ModelProvider? = null,
)

/** O modelo de um agente ou do Roteador como a tela o diz. */
fun modelSummary(
    kind: PickerTargetKind,
    model: ModelSelection?,
    companies: List<ModelCompany>,
): ModelSummary {
    if (model == null) return ModelSummary(if (kind.isRestricted) PickerTexts.APP_MODEL else PickerTexts.FOLLOW_CONVERSATION)
    val choice = findChoice(companies, model)
    return ModelSummary(choice?.model?.name ?: model.model, choice?.connection?.name, choice?.company?.id, model.provider)
}
