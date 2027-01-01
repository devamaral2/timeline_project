package app.braid.mobile.domain.chat

import app.braid.mobile.domain.machines.MACHINE_PROVIDER_LABEL
import app.braid.mobile.domain.machines.isMachineProviderId
import app.braid.mobile.domain.providers.CUSTOM_PROVIDER_LABEL
import app.braid.mobile.domain.providers.isCustomProviderId
import app.braid.mobile.domain.request.FreeUsageTexts
import app.braid.mobile.domain.request.MODEL_RETIRED_CODE
import app.braid.mobile.domain.request.ModelConnection
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection

/** A escolha da memória do seletor: a atual e o último modelo de cada provedor (a troca de provedor o retoma). */
data class StoredModelSelection(
    val current: ModelSelection,
    val models: Map<ModelProvider, String> = emptyMap(),
)

/**
 * Onde o aparelho guarda os modelos favoritos do seletor (`braid.model-favorites` no web). A escolha de modelo não fica no
 * aparelho (spec #434): o padrão é o da pessoa, no servidor, e trocar numa conversa não o muda.
 */
interface ModelSelectionStore {
    /** Os ids favoritos, na ordem em que foram guardados; ausentes ou ilegíveis valem lista vazia. */
    suspend fun readFavorites(): List<String>

    suspend fun writeFavorites(favorites: List<String>)
}

/** "A OpenAI não está ligada neste ambiente.": o aviso de um comando de provedor sem chave. */
fun providerOffText(provider: ModelProvider): String =
    when (provider) {
        ModelProvider.OpenRouter -> "O OpenRouter não está ligado neste ambiente."
        ModelProvider.OpenAi -> "A OpenAI não está ligada neste ambiente."
        ModelProvider.Anthropic -> "A Anthropic não está ligada neste ambiente."
        ModelProvider.ClaudeCode -> "O Claude Code da assinatura não está ligado neste ambiente."
        else -> "O provedor ${provider.code} não está ligado neste ambiente."
    }

/** Sem nenhum provedor ligado (o `GET /api/requests/model/options` responde 404): o chat explica e leva a Configurações. */
const val MODEL_OFF_TEXT = FreeUsageTexts.CHAT_OFF

/** O atalho para Configurações nos erros do modelo da pessoa e na falta de provedor; leva a "Provedores" ou a "Agentes". */
const val MODEL_SETTINGS_LINK_TEXT = "Abrir Configurações"

/** Onde o atalho leva: o modelo aposentado se troca em Agentes (o modelo padrão); a chave e os computadores, em Provedores. */
enum class ModelSettingsTarget { Providers, Agents }

/** O destino do atalho para o erro [code] (`modelSettingsHref` do web); sem código, Provedores. */
fun modelSettingsTarget(code: String?): ModelSettingsTarget =
    if (code == MODEL_RETIRED_CODE) ModelSettingsTarget.Agents else ModelSettingsTarget.Providers

/** O aviso de quando o modo modelo liga: o nome do modelo, o do provedor e como voltar. */
fun modelEnterText(
    options: ModelOptions,
    selection: ModelSelection,
): String =
    "Agora você está falando com ${modelName(options, selection)} (${providerName(options, selection.provider)}). " +
        "Escreva /app para voltar ao assistente da agenda."

/** As conexões de um provedor nas opções; vazio quando a pessoa não o tem. */
fun ModelOptions.connectionsOf(provider: ModelProvider): List<ModelConnection> =
    companies.flatMap { company -> company.models.flatMap { model -> model.connections.filter { it.provider == provider } } }

/** A escolha inicial é o padrão da pessoa (`options.default`), não uma guardada no aparelho. */
fun defaultSelectionState(options: ModelOptions): StoredModelSelection =
    StoredModelSelection(options.default, mapOf(options.default.provider to options.default.model))

/** O nome do modelo ("Claude Sonnet 5.5"); sem ele na lista, o próprio id. */
fun modelName(
    options: ModelOptions?,
    selection: ModelSelection,
): String = options?.let { findChoice(it.companies, selection) }?.model?.name ?: selection.model

/** O nome da conexão de um provedor ("Anthropic"); sem ele na lista, o próprio id ou, numa API personalizada ou num computador, o que ele é. */
fun providerName(
    options: ModelOptions?,
    id: ModelProvider,
): String =
    options
        ?.connectionsOf(id)
        ?.firstOrNull()
        ?.name
        ?.takeIf { it.isNotEmpty() }
        ?: when {
            isCustomProviderId(id.code) -> CUSTOM_PROVIDER_LABEL
            isMachineProviderId(id.code) -> MACHINE_PROVIDER_LABEL
            else -> id.code
        }

/** A escolha roda pelo Claude Code da assinatura (ADR 0037): o chat oferece os comandos `/` dele. */
fun isClaudeCode(selection: ModelSelection?): Boolean = selection?.provider == ModelProvider.ClaudeCode

/** O que o chat diz enquanto espera a resposta do agente: "Falando com Sonnet 5.5". */
fun pendingLabelOf(
    agent: ChatAgent,
    selection: ModelSelection?,
    options: ModelOptions?,
    local: LocalResponder? = null,
): String =
    when (agent) {
        ChatAgent.Model -> if (selection != null) "Falando com ${modelName(options, selection)}" else "Falando com o modelo"
        ChatAgent.Local -> "Lendo ${localName(local)}"
    }

/** O modelo de um provedor: o lembrado, se ele ainda o oferece; senão o padrão dele, ou o primeiro. */
private fun providerModel(
    connections: List<ModelConnection>,
    remembered: String?,
): String? {
    val chosen =
        connections.firstOrNull { it.model == remembered }
            ?: connections.firstOrNull { it.providerDefault }
            ?: connections.firstOrNull()
    return chosen?.model
}

/**
 * A escolha inicial é o padrão da pessoa (`options.default`). Confere a escolha da pessoa contra o que o servidor oferece:
 * provedor desconhecido volta ao padrão do servidor; modelo desconhecido vira o padrão do provedor. O nível pedido segue:
 * quem o ajusta ao modelo é `effectiveSelection`, no envio. Sem escolha, o padrão. O computador que desligou sai da lista, mas a
 * escolha fica (ADR 0107): o pedido diz que ele está desligado, e a conversa não passa para outro modelo sem a pessoa pedir.
 */
fun resolveSelection(
    options: ModelOptions,
    stored: StoredModelSelection?,
): StoredModelSelection {
    val models = stored?.models.orEmpty()
    val current = stored?.current
    val connections = current?.let { options.connectionsOf(it.provider) }.orEmpty()
    if (current != null && connections.isEmpty() && isMachineProviderId(current.provider.code)) {
        return StoredModelSelection(current, models)
    }
    val model = current?.let { providerModel(connections, it.model) }
    if (current == null || model == null) {
        return StoredModelSelection(options.default, models + (options.default.provider to options.default.model))
    }
    return StoredModelSelection(current.copy(model = model), models + (current.provider to model))
}

/** Troca de provedor: usa o modelo que ele tinha na última vez (se ainda existe) ou o padrão dele. */
fun StoredModelSelection.withProvider(
    options: ModelOptions,
    id: ModelProvider,
): StoredModelSelection {
    val model = providerModel(options.connectionsOf(id), models[id]) ?: return this
    return StoredModelSelection(current.copy(provider = id, model = model), models + (id to model))
}
