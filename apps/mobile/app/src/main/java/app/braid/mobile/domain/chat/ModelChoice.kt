package app.braid.mobile.domain.chat

import app.braid.mobile.domain.request.FreeUsageTexts
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelProviderOption
import app.braid.mobile.domain.request.ModelSelection
import java.util.Locale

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

/** O atalho para Configurações nos erros do modelo da pessoa e na falta de provedor; leva à tela de Provedores. */
const val MODEL_SETTINGS_LINK_TEXT = "Abrir Configurações"

/** O aviso de quando o modo modelo liga: o nome do modelo, o do provedor e como voltar. */
fun modelEnterText(
    options: ModelOptions,
    selection: ModelSelection,
): String =
    "Agora você está falando com ${modelName(options, selection)} (${providerName(options, selection.provider)}). " +
        "Escreva /app para voltar ao assistente da agenda."

fun ModelOptions.providerOf(id: ModelProvider): ModelProviderOption? = providers.firstOrNull { it.id == id }

/** A escolha inicial é o padrão da pessoa (`options.default`), não uma guardada no aparelho. */
fun defaultSelectionState(options: ModelOptions): StoredModelSelection =
    StoredModelSelection(options.default, mapOf(options.default.provider to options.default.model))

/** O nome curto do modelo ("Sonnet 5.5"); sem ele na lista, o próprio id. */
fun modelName(
    options: ModelOptions?,
    selection: ModelSelection,
): String =
    options
        ?.providerOf(selection.provider)
        ?.models
        ?.firstOrNull { it.id == selection.model }
        ?.name ?: selection.model

/** O nome do provedor ("Anthropic"); sem ele na lista, o próprio id. */
fun providerName(
    options: ModelOptions?,
    id: ModelProvider,
): String = options?.providerOf(id)?.name?.takeIf { it.isNotEmpty() } ?: id.code

/** O rodapé de uma resposta: "sonnet 5.5 · médio · anthropic"; no Claude Code da assinatura, "… · claude code". */
fun modelFooter(
    options: ModelOptions?,
    selection: ModelSelection,
): String {
    val provider = if (selection.provider == ModelProvider.ClaudeCode) "claude code" else selection.provider.code
    return "${modelName(options, selection)} · ${selection.effort.label} · $provider".lowercase(Locale.ROOT)
}

/** A escolha roda pelo Claude Code da assinatura (ADR 0037): o chat oferece os comandos `/` dele. */
fun isClaudeCode(selection: ModelSelection?): Boolean = selection?.provider == ModelProvider.ClaudeCode

/** O que o chat diz enquanto espera a resposta do agente: "Falando com Sonnet 5.5". */
fun pendingLabelOf(
    agent: ChatAgent,
    selection: ModelSelection?,
    options: ModelOptions?,
): String =
    when (agent) {
        ChatAgent.Model -> if (selection != null) "Falando com ${modelName(options, selection)}" else "Falando com o modelo"
        ChatAgent.Local -> "Lendo $LOCAL_ROUTE_NAME"
    }

/**
 * A escolha inicial é o padrão da pessoa (`options.default`). Confere a escolha da pessoa contra o que o servidor oferece:
 * provedor desconhecido volta ao padrão do servidor; modelo desconhecido vira o padrão do provedor; esforço desconhecido, o do
 * padrão. Sem escolha, o padrão.
 */
fun resolveSelection(
    options: ModelOptions,
    stored: StoredModelSelection?,
): StoredModelSelection {
    val models = stored?.models.orEmpty()
    val current = stored?.current
    val provider = current?.let { options.providerOf(it.provider) }
    if (current == null || provider == null) {
        return StoredModelSelection(options.default, models + (options.default.provider to options.default.model))
    }
    val model = if (provider.models.any { it.id == current.model }) current.model else provider.defaultModel
    val effort = if (current.effort in options.efforts) current.effort else options.default.effort
    return StoredModelSelection(current.copy(model = model, effort = effort), models + (current.provider to model))
}

/** Troca de provedor: usa o modelo que ele tinha na última vez (se ainda existe) ou o padrão dele. */
fun StoredModelSelection.withProvider(
    options: ModelOptions,
    id: ModelProvider,
): StoredModelSelection {
    val provider = options.providerOf(id) ?: return this
    val remembered = models[id]
    val model = if (remembered != null && provider.models.any { it.id == remembered }) remembered else provider.defaultModel
    return StoredModelSelection(current.copy(provider = id, model = model), models + (id to model))
}
