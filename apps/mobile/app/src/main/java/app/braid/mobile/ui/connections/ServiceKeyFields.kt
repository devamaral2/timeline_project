package app.braid.mobile.ui.connections

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.domain.connections.ServiceKeyField
import app.braid.mobile.domain.connections.ServiceKeyForm
import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.ui.agents.FormField
import app.braid.mobile.ui.documents.openOutside
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.providers.ButtonTone
import app.braid.mobile.ui.providers.KeyFormColumn
import app.braid.mobile.ui.providers.ProvidersButton
import app.braid.mobile.ui.providers.SheetDialog
import app.braid.mobile.ui.secret.SecretKeyField

private val FieldShape = RoundedCornerShape(8.dp)

/** O que a pessoa faz no formulário da chave de um serviço. */
class ServiceKeyActions(
    val onType: (ServiceKeyField, String) -> Unit,
    val onSave: () -> Unit,
)

/** Os dados que um serviço sem login pede para ligar a conta, quase sempre só a chave de API: na seção dos detalhes e no diálogo. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ServiceKeyFields(
    service: Toolkit,
    form: ServiceKeyForm,
    draft: ServiceKeyDraft,
    hasAccount: Boolean,
    actions: ServiceKeyActions,
    /** O primeiro campo já com o teclado, no diálogo. */
    autoFocus: Boolean = false,
    /** O "Cancelar" do diálogo. */
    onCancel: (() -> Unit)? = null,
) {
    val scheme = MaterialTheme.colorScheme
    val context = LocalContext.current
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (autoFocus) first.requestFocus() }
    KeyFormColumn(draft.problem) {
        form.fields.forEachIndexed { index, field ->
            ServiceKeyInput(
                field = field,
                draft = draft,
                actions = actions,
                modifier = if (index == 0) Modifier.focusRequester(first) else Modifier,
            )
        }
        draft.problem?.let {
            Text(
                it,
                Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                color = scheme.error,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        FieldHelp(ServiceKeyTexts.help(service.slug, hasAccount))
        safeHttpUrl(form.helpUrl)?.let { url ->
            EditorialActionButton(
                label = ServiceKeyTexts.getKey(service.name),
                enabled = true,
                tone = ActionTone.BrandOutline,
                onClick = { openOutside(context, url) },
            )
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ProvidersButton(
                if (draft.saving) ServiceKeyTexts.SAVING else ServiceKeyTexts.SAVE,
                ButtonTone.Primary,
                onClick = actions.onSave,
                enabled = draft.canSave(form),
            )
            onCancel?.let { ProvidersButton(ServiceKeyTexts.CANCEL, ButtonTone.Outline, onClick = it, enabled = !draft.saving) }
        }
    }
}

@Composable
private fun ServiceKeyInput(
    field: ServiceKeyField,
    draft: ServiceKeyDraft,
    actions: ServiceKeyActions,
    modifier: Modifier,
) {
    val label = if (field.required) field.label else ServiceKeyTexts.optional(field.label)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            label,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        if (field.secret) {
            SecretKeyField(
                value = draft.value(field),
                onValueChange = { actions.onType(field, it) },
                description = label,
                onDone = actions.onSave,
                modifier = modifier,
                placeholder = ServiceKeyTexts.PLACEHOLDER,
                shape = FieldShape,
                minHeight = 48.dp,
                invalid = draft.problem != null,
            )
        } else {
            FormField(
                value = draft.value(field),
                onChange = { actions.onType(field, it) },
                label = label,
                placeholder = field.defaultValue.orEmpty(),
                error = draft.problem,
                modifier = modifier,
                singleLine = true,
                keyboard =
                    KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        imeAction = ImeAction.Done,
                    ),
                actions = KeyboardActions(onDone = { actions.onSave() }),
            )
        }
        field.description?.let { FieldHelp(it) }
    }
}

@Composable
private fun FieldHelp(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
}

/** O diálogo de "Conectar" num serviço sem login: a chave é colada aqui, sem sair do app. */
@Composable
internal fun ServiceKeyDialog(
    asked: AskedServiceKey,
    hasAccount: Boolean,
    actions: ServiceKeyActions,
    onDismiss: () -> Unit,
) {
    SheetDialog(ServiceKeyTexts.dialogTitle(asked.service.name), rememberPickerReducedMotion(), onDismiss = onDismiss) {
        ServiceKeyFields(
            service = asked.service,
            form = asked.form,
            draft = asked.draft,
            hasAccount = hasAccount,
            actions = actions,
            autoFocus = true,
            onCancel = onDismiss,
        )
    }
}
