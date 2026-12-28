package app.braid.mobile.domain.providers

import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import java.net.IDN
import java.util.Locale

/*
 * As APIs personalizadas (ADR 0098): o cadastro que a pessoa faz de um serviço fora do catálogo e as regras do formulário dele,
 * as de `lib/providers/custom.ts` do web, conferidas pelas fixtures. A chave não faz parte do cadastro: ela vai para o vault.
 */

/** Quem escreveu, quando só se sabe o id de uma API personalizada (`CUSTOM_PROVIDER_LABEL` do contrato). */
const val CUSTOM_PROVIDER_LABEL = "API personalizada"

/** O id de uma API personalizada começa assim, e o de nenhum outro provedor. */
fun isCustomProviderId(id: String): Boolean = id.startsWith("custom-")

const val MAX_CUSTOM_API_NAME = 60
const val MAX_CUSTOM_API_URL = 500
const val MAX_CUSTOM_MODEL_TEXT = 200
const val MAX_CUSTOM_API_MODELS = 50
const val MAX_TOKENS_DIGITS = 9

private const val DEFAULT_CONTEXT_WINDOW = 128_000
private const val DEFAULT_MAX_TOKENS = 16_384
private val CONTEXT_RANGE = 4_000..10_000_000
private val MAX_TOKENS_RANGE = 256..1_000_000

enum class CustomApiFormat(
    val code: String,
    val label: String,
) {
    Completions("openai-completions", CustomApiTexts.FORMAT_COMPLETIONS),
    Responses("openai-responses", CustomApiTexts.FORMAT_RESPONSES),
    Anthropic("anthropic-messages", CustomApiTexts.FORMAT_ANTHROPIC),
}

data class CustomModel(
    val id: String,
    /** Nulo só ao enviar sem nome: a API usa o id. */
    val name: String?,
    val reasoning: Boolean,
    val images: Boolean,
    val contextWindow: Int,
    val maxTokens: Int,
)

/** O cadastro de uma API personalizada, como a API o devolve na lista de provedores. */
data class CustomApi(
    val baseUrl: String,
    val format: CustomApiFormat,
    val authHeader: Boolean,
    val models: List<CustomModel>,
)

/** O que o `PUT` manda; o `POST` acrescenta o endereço. */
data class CustomApiInput(
    val name: String,
    val format: CustomApiFormat,
    val authHeader: Boolean,
    val models: List<CustomModel>,
)

/** O que a API devolve ao salvar. */
data class SavedCustomApi(
    val id: String,
    val name: String,
    val config: CustomApi,
)

/** Um modelo como está no formulário: os números são o texto digitado. */
data class CustomModelDraft(
    val id: String = "",
    val name: String = "",
    val contextWindow: String = DEFAULT_CONTEXT_WINDOW.toString(),
    val maxTokens: String = DEFAULT_MAX_TOKENS.toString(),
    val reasoning: Boolean = false,
    val images: Boolean = false,
)

data class CustomApiDraft(
    val name: String = "",
    val baseUrl: String = "",
    val format: CustomApiFormat = CustomApiFormat.Completions,
    val authHeader: Boolean = true,
    val models: List<CustomModelDraft> = listOf(CustomModelDraft()),
)

/** O formulário com o que a API já tem. O nome igual ao id é o que ela preencheu sozinha. */
fun customApiDraft(
    name: String,
    config: CustomApi,
): CustomApiDraft =
    CustomApiDraft(
        name = name,
        baseUrl = config.baseUrl,
        format = config.format,
        authHeader = config.authHeader,
        models =
            config.models.map {
                CustomModelDraft(
                    id = it.id,
                    name = it.name?.takeIf { name -> name != it.id }.orEmpty(),
                    contextWindow = it.contextWindow.toString(),
                    maxTokens = it.maxTokens.toString(),
                    reasoning = it.reasoning,
                    images = it.images,
                )
            },
    )

enum class CustomApiField(
    val code: String,
) {
    Name("name"),
    BaseUrl("baseUrl"),
    ModelId("id"),
    ContextWindow("contextWindow"),
    MaxTokens("maxTokens"),
    Key("key"),
}

/** [field] é onde o foco vai; num modelo, [model] é a posição dele. */
data class CustomApiProblem(
    val field: CustomApiField,
    val text: String,
    val model: Int? = null,
)

/** O que não é espaço nem acento, como o `[\x21-\x7e]+` do web. */
private val VISIBLE_ASCII = Regex("[\\x21-\\x7e]+")
private val DIGITS = Regex("[0-9]{1,$MAX_TOKENS_DIGITS}")

/** O `\s` do JS, que o regex do Android não tem, entra como `\p{Z}` e o BOM. */
private val ADDRESS = Regex("https://([^\\s\\p{Z}\\uFEFF\\\\{}?#@/]+)(/[^\\s\\p{Z}\\uFEFF\\\\{}?#@]*)?", RegexOption.IGNORE_CASE)

/** O último pedaço de um nome público começa com letra: um IP, em qualquer escrita, não passa. */
private val PUBLIC_NAME = Regex("[a-z0-9_-]+(\\.[a-z0-9_-]+)*\\.[a-z][a-z0-9-]*")
private val LOCAL_SUFFIXES = listOf(".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".svc")

/** O `customProviderBaseUrl` do contrato, só para avisar antes do envio: quem decide é a API. */
fun customApiAddressAccepted(typed: String): Boolean {
    val text = typed.trim()
    if (text.length > MAX_CUSTOM_API_URL) return false
    val authority = ADDRESS.matchEntire(text)?.groupValues?.get(1) ?: return false
    val host = runCatching { IDN.toASCII(authority.removeSuffix(":443").removeSuffix(".")) }.getOrNull()?.lowercase(Locale.ROOT)
    return host != null && PUBLIC_NAME.matches(host) && LOCAL_SUFFIXES.none(host::endsWith)
}

private fun tokens(text: String): Int? = text.trim().takeIf(DIGITS::matches)?.toInt()

private fun thousands(value: Int): String = "%,d".format(Locale.US, value).replace(',', '.')

private fun modelProblem(
    models: List<CustomModelDraft>,
    position: Int,
): CustomApiProblem? {
    val model = models[position]
    val id = model.id.trim()
    val wrong =
        when {
            id.isEmpty() -> CustomApiTexts.MODEL_ID_MISSING
            !VISIBLE_ASCII.matches(id) -> CustomApiTexts.MODEL_ID_INVALID
            models.take(position).any { it.id.trim() == id } -> CustomApiTexts.MODEL_ID_REPEATED
            else -> null
        }
    if (wrong != null) return CustomApiProblem(CustomApiField.ModelId, wrong, position)
    val numbers =
        listOf(
            Triple(CustomApiField.ContextWindow, model.contextWindow, CONTEXT_RANGE),
            Triple(CustomApiField.MaxTokens, model.maxTokens, MAX_TOKENS_RANGE),
        )
    return numbers.firstOrNull { (_, typed, range) -> tokens(typed)?.let { it in range } != true }?.let { (field, _, range) ->
        CustomApiProblem(field, CustomApiTexts.tokensInvalid(thousands(range.first), thousands(range.last)), position)
    }
}

/** O primeiro problema, na ordem do formulário; `null` quando dá para enviar. O endereço de uma API que existe não muda. */
fun customApiProblem(
    draft: CustomApiDraft,
    key: String,
    creating: Boolean,
): CustomApiProblem? {
    if (draft.name.isBlank()) return CustomApiProblem(CustomApiField.Name, CustomApiTexts.NAME_MISSING)
    if (creating && !customApiAddressAccepted(draft.baseUrl)) return CustomApiProblem(CustomApiField.BaseUrl, CustomApiTexts.URL_INVALID)
    draft.models.indices
        .firstNotNullOfOrNull { modelProblem(draft.models, it) }
        ?.let { return it }
    val typed = key.trim()
    val refused = creating && typed.isNotEmpty() && (typed.length < VAULT_KEY_MIN_LENGTH || !VISIBLE_ASCII.matches(typed))
    return if (refused) CustomApiProblem(CustomApiField.Key, ProvidersTexts.INVALID_KEY) else null
}

/** O que vai para a API de um rascunho sem problema. As APIs da OpenAI já mandam a chave como `Bearer`. */
fun customApiInput(draft: CustomApiDraft): CustomApiInput =
    CustomApiInput(
        name = draft.name.trim(),
        format = draft.format,
        authHeader = draft.format != CustomApiFormat.Anthropic || draft.authHeader,
        models =
            draft.models.map {
                CustomModel(
                    id = it.id.trim(),
                    name = it.name.trim().ifEmpty { null },
                    reasoning = it.reasoning,
                    images = it.images,
                    contextWindow = tokens(it.contextWindow) ?: DEFAULT_CONTEXT_WINDOW,
                    maxTokens = tokens(it.maxTokens) ?: DEFAULT_MAX_TOKENS,
                )
            },
    )

/** A linha de uma API que acabou de ser salva, antes de a lista ser relida. Os níveis de raciocínio só vêm na releitura. */
fun customApiProvider(
    saved: SavedCustomApi,
    previous: Provider? = null,
): Provider =
    Provider(
        id = saved.id,
        name = saved.name,
        defaultModel =
            saved.config.models
                .firstOrNull()
                ?.id
                .orEmpty(),
        models = saved.config.models.map { ProviderModel(it.id, it.name ?: it.id, emptyList()) },
        connected = previous?.connected == true,
        current = previous?.current,
        candidate = previous?.candidate,
        custom = saved.config,
    )

/** O endereço como a linha o mostra, e o formato com quantos modelos a API tem. */
fun customApiAddress(config: CustomApi): String = config.baseUrl.removePrefix("https://")

fun customApiSummary(config: CustomApi): String = "${config.format.label} · ${CustomApiTexts.modelCount(config.models.size)}"

/** Por que a API recusou o cadastro; [text] é o que ela mesma escreveu, quando a pessoa deve ler aquilo. */
class CustomApiRefusedException(
    val reason: Reason,
    val text: String? = null,
    cause: Throwable,
) : Exception(cause) {
    enum class Reason { Limit, Address, Gone, Sensitive }
}

/** O que dizer no pé do formulário quando a API não foi salva. */
fun customApiFailure(refusal: CustomApiRefusedException?): String =
    when (refusal?.reason) {
        CustomApiRefusedException.Reason.Sensitive -> refusal.text ?: CustomApiTexts.SAVE_FAILED
        CustomApiRefusedException.Reason.Limit -> CustomApiTexts.LIMIT
        CustomApiRefusedException.Reason.Address -> CustomApiTexts.URL_INVALID
        CustomApiRefusedException.Reason.Gone -> CustomApiTexts.GONE
        null -> CustomApiTexts.SAVE_FAILED
    }
