package app.braid.mobile.domain.connections

import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProviderModel
import app.braid.mobile.domain.providers.Service
import app.braid.mobile.domain.providers.WayStatus
import app.braid.mobile.domain.providers.wayStatus
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import java.net.IDN
import java.net.URI

/*
 * Os outros provedores de modelos (ADR 0098): os que a pessoa acrescenta em Conexões com o próprio endereço e a própria chave, sem
 * o Composio. As regras são as de `@repo/contracts/custom-providers` e `lib/connections/custom-providers.ts` do web, conferidas pela
 * fixture `custom-provider-rules`.
 */

const val MAX_CUSTOM_PROVIDERS = 10
const val MAX_CUSTOM_PROVIDER_MODELS = 20
const val MAX_CUSTOM_PROVIDER_NAME = 60
const val MAX_CUSTOM_PROVIDER_ADDRESS = 300
const val MAX_CUSTOM_MODEL_ID = 200
const val MAX_CUSTOM_MODEL_NAME = 80

data class CustomProviderModel(
    val id: String,
    val name: String,
)

data class CustomProvider(
    /** Também o nome da chave dele no vault. */
    val id: String,
    val name: String,
    val baseUrl: String,
    val models: List<CustomProviderModel>,
    val connected: Boolean,
    val current: VaultKey? = null,
    val candidate: VaultKey? = null,
)

/** [ready] falso: o servidor não tem o par do vault e nenhuma chave pode ser salva. */
data class CustomProvidersOverview(
    val ready: Boolean,
    val providers: List<CustomProvider>,
)

/** O nome vazio de um modelo vale o identificador. */
data class CustomProviderInput(
    val name: String,
    val models: List<CustomProviderModel>,
)

interface CustomProvidersRepository {
    suspend fun list(): CustomProvidersOverview

    suspend fun create(
        input: CustomProviderInput,
        address: String,
    ): CustomProvider

    /** O endereço de um provedor salvo não muda. */
    suspend fun update(
        id: String,
        input: CustomProviderInput,
    ): CustomProvider

    /** Apaga o provedor e a chave dele. */
    suspend fun remove(id: String)
}

/** A API recusou o provedor; [code] é um dos `CUSTOM_PROVIDER_ERROR_CODES` do contrato. */
class CustomProviderRefusedException(
    val code: String?,
    cause: Throwable,
) : Exception(cause)

/** O provedor na forma que o campo de chave e o Vault usam. */
fun CustomProvider.asProvider() =
    Provider(
        id = id,
        name = name,
        defaultModel = models.firstOrNull()?.id.orEmpty(),
        models = models.map { ProviderModel(it.id, it.name, emptyList()) },
        connected = connected,
        current = current,
        candidate = candidate,
    )

fun CustomProvider.asService() =
    Service(id, name, "de $name", "o serviço", "Por $name", asProvider(), plan = null, local = false, connected = connected)

/** A situação da chave na linha. Sem resposta, a causa mais comum é o endereço ou o modelo, que só a pessoa sabe conferir. */
fun customProviderStatus(provider: CustomProvider): WayStatus {
    if (provider.candidate?.checkFailed != true) return wayStatus(KeyWay.Key, provider.asProvider(), tool = true)
    val kept = provider.current?.status == VaultKeyStatus.Valid
    return WayStatus(if (kept) CustomProviderTexts.NO_ANSWER_NEW else CustomProviderTexts.NO_ANSWER, alert = true)
}

/** "modelos.exemplo.com/v1 · 2 modelos". */
fun customProviderSummary(provider: CustomProvider): String {
    val count = provider.models.size
    return "${provider.baseUrl.replaceFirst("https://", "")} · ${if (count == 1) "1 modelo" else "$count modelos"}"
}

private val INTERNAL_SUFFIXES = listOf(".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".svc")
private val PUBLIC_NAME = Regex("\\.[a-z][a-z0-9-]*$")

/** O endereço serve: só https, na porta 443, com um nome público, sem usuário, busca nem âncora. Quem o guarda em ordem é a API. */
fun isCustomProviderAddress(raw: String): Boolean {
    val text = raw.trim()
    if (text.length > MAX_CUSTOM_PROVIDER_ADDRESS) return false
    val uri = runCatching { URI(text) }.getOrNull() ?: return false
    val authority = uri.rawAuthority ?: return false
    if (!uri.scheme.equals("https", ignoreCase = true) || uri.rawQuery != null || uri.rawFragment != null || '@' in authority) return false
    val name = authority.removeSuffix(":443").removeSuffix(".")
    // O que sobra com dois-pontos é outra porta ou um IPv6.
    if (':' in name) return false
    val host = runCatching { IDN.toASCII(name).lowercase() }.getOrNull() ?: return false
    return PUBLIC_NAME.containsMatchIn(host) && INTERNAL_SUFFIXES.none(host::endsWith)
}

/** O que se digita de um provedor, sem a chave: ela fica à parte, num `SecretDraft`. */
data class CustomProviderDraft(
    val name: String = "",
    val address: String = "",
    val models: List<DraftModel> = listOf(DraftModel()),
)

/** Uma linha de modelo do formulário; [row] a identifica enquanto outras entram e saem. */
data class DraftModel(
    val id: String = "",
    val name: String = "",
    val row: Int = 0,
)

enum class CustomProviderField { Name, Address, Models, Key }

/** O que não serviu, e o campo dele; sem [field], a recusa é do pedido inteiro. */
data class CustomProviderProblem(
    val text: String,
    val field: CustomProviderField? = null,
)

private val MODEL_ID = Regex("[\\x21-\\x7e]+")

fun DraftModel.invalidId(): Boolean = id.trim().let { it.isNotEmpty() && !MODEL_ID.matches(it) }

/** O primeiro campo que falta ou não serve. Ao editar, o endereço e a [key] ficam de fora. */
fun draftProblem(
    draft: CustomProviderDraft,
    key: String,
    editing: Boolean,
): CustomProviderProblem? =
    when {
        draft.name.isBlank() -> CustomProviderProblem(CustomProviderTexts.NAME_MISSING, CustomProviderField.Name)
        !editing && !isCustomProviderAddress(draft.address) ->
            CustomProviderProblem(CustomProviderTexts.ADDRESS_INVALID, CustomProviderField.Address)
        draft.models.all { it.id.isBlank() } || draft.models.any { it.id.isBlank() && it.name.isNotBlank() } ->
            CustomProviderProblem(CustomProviderTexts.MODEL_MISSING, CustomProviderField.Models)
        draft.models.any(DraftModel::invalidId) -> CustomProviderProblem(CustomProviderTexts.MODEL_SPACES, CustomProviderField.Models)
        !editing && key.trim().length < VAULT_KEY_MIN_LENGTH ->
            CustomProviderProblem(CustomProviderTexts.KEY_MISSING, CustomProviderField.Key)
        else -> null
    }

/** O que vai à API: sem as linhas de modelo vazias. */
fun draftInput(draft: CustomProviderDraft) =
    CustomProviderInput(
        name = draft.name.trim(),
        models = draft.models.filter { it.id.isNotBlank() }.map { CustomProviderModel(it.id.trim(), it.name.trim()) },
    )

/** O rascunho de quem edita; o nome igual ao identificador é o de quem não deu nome. */
fun CustomProvider.asDraft() =
    CustomProviderDraft(
        name = name,
        address = baseUrl,
        models = models.mapIndexed { row, model -> DraftModel(model.id, if (model.name == model.id) "" else model.name, row) },
    )

/** O campo e o texto de uma recusa da API pelo `code`; sem um conhecido, o erro geral. */
fun customProviderFailure(code: String?): CustomProviderProblem =
    when (code) {
        "custom_provider_address_invalid" -> CustomProviderProblem(CustomProviderTexts.ADDRESS_INVALID, CustomProviderField.Address)
        "custom_provider_name_taken" -> CustomProviderProblem(CustomProviderTexts.NAME_TAKEN, CustomProviderField.Name)
        "custom_provider_limit_reached" -> CustomProviderProblem(CustomProviderTexts.LIMIT_REACHED)
        else -> CustomProviderProblem(CustomProviderTexts.SAVE_FAILED)
    }
