package app.braid.mobile.ui.connections

import androidx.compose.runtime.Immutable
import app.braid.mobile.domain.connections.ConnectionKeyMissingException
import app.braid.mobile.domain.connections.ConnectionsRepository
import app.braid.mobile.domain.connections.ServiceKeyField
import app.braid.mobile.domain.connections.ServiceKeyForm
import app.braid.mobile.domain.connections.ServiceKeyRejectedException
import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.ui.secret.SecretDraft
import kotlinx.coroutines.CancellationException

/** O tamanho máximo de um dado, o do contrato. */
internal const val SERVICE_KEY_MAX_LENGTH = 4000

/**
 * O que a pessoa digitou nos campos de um serviço sem login. Sai quando o Composio aceita, quando ela cancela e quando
 * deixa a tela. Ir a outro app não apaga, ao contrário da chave do Composio: um serviço pode pedir dois dados, e cada
 * um costuma ser copiado de uma página.
 */
@Immutable
data class ServiceKeyDraft(
    /** Pelo nome do campo; sem entrada, o campo mostra o valor sugerido. */
    val values: Map<String, SecretDraft> = emptyMap(),
    val saving: Boolean = false,
    val problem: String? = null,
) {
    /** O valor sugerido só aparece num campo à vista. */
    fun value(field: ServiceKeyField): String =
        values[field.name]?.value ?: field.defaultValue
            .takeUnless { field.secret }
            .orEmpty()

    fun typed(
        field: ServiceKeyField,
        value: String,
    ): ServiceKeyDraft = copy(values = values + (field.name to SecretDraft(value.take(SERVICE_KEY_MAX_LENGTH))), problem = null)

    fun canSave(form: ServiceKeyForm): Boolean = !saving && form.fields.all { !it.required || value(it).isNotBlank() }

    /** O que vai no `POST`: um campo opcional vazio fica de fora. */
    fun credentials(form: ServiceKeyForm): Map<String, String> =
        form.fields.associate { it.name to value(it).trim() }.filterValues(String::isNotEmpty)
}

/** O diálogo de "Conectar" num serviço sem login. */
@Immutable
data class AskedServiceKey(
    val service: Toolkit,
    val form: ServiceKeyForm,
    val draft: ServiceKeyDraft = ServiceKeyDraft(),
)

/** Como terminou o envio dos dados do serviço. */
internal sealed interface ServiceKeyOutcome {
    data object Saved : ServiceKeyOutcome

    /** Falta a chave do próprio Composio: a tela passa a pedi-la. */
    data object ComposioKeyMissing : ServiceKeyOutcome

    data class Problem(
        val text: String,
    ) : ServiceKeyOutcome
}

internal suspend fun ConnectionsRepository.sendServiceKey(
    toolkit: String,
    credentials: Map<String, String>,
): ServiceKeyOutcome =
    try {
        connectWithKey(toolkit, credentials)
        ServiceKeyOutcome.Saved
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: ConnectionKeyMissingException) {
        ServiceKeyOutcome.ComposioKeyMissing
    } catch (_: ServiceKeyRejectedException) {
        ServiceKeyOutcome.Problem(ServiceKeyTexts.REJECTED)
    } catch (_: Exception) {
        ServiceKeyOutcome.Problem(ServiceKeyTexts.FAILED)
    }
