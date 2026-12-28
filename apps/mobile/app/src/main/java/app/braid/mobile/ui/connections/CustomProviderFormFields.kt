package app.braid.mobile.ui.connections

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.connections.CustomProviderField
import app.braid.mobile.domain.connections.CustomProviderTexts
import app.braid.mobile.domain.connections.DraftModel
import app.braid.mobile.domain.connections.MAX_CUSTOM_MODEL_ID
import app.braid.mobile.domain.connections.MAX_CUSTOM_MODEL_NAME
import app.braid.mobile.domain.connections.MAX_CUSTOM_PROVIDER_ADDRESS
import app.braid.mobile.domain.connections.MAX_CUSTOM_PROVIDER_MODELS
import app.braid.mobile.domain.connections.MAX_CUSTOM_PROVIDER_NAME
import app.braid.mobile.domain.connections.invalidId
import app.braid.mobile.ui.agents.FormField
import app.braid.mobile.ui.providers.ButtonTone
import app.braid.mobile.ui.providers.ProvidersButton
import app.braid.mobile.ui.secret.SecretKeyField

private val FieldShape = RoundedCornerShape(8.dp)

/** Sem correção nem maiúscula: um endereço ou um identificador vai como foi escrito. */
private val PLAIN = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)

/**
 * Um provedor da pessoa: nome, endereço, modelos e, ao adicionar, a chave. Ao editar, o endereço só aparece: ele não muda, para a
 * chave salva nunca ir a outro lugar.
 */
@Composable
internal fun CustomProviderFormFields(
    form: CustomProviderForm,
    canSave: Boolean,
    viewModel: CustomProvidersViewModel,
    onCancel: (() -> Unit)?,
) {
    val focus = remember { CustomProviderField.entries.associateWith { FocusRequester() } }
    // A cada recusa o foco vai ao campo com o problema; girar a tela não o rouba de novo.
    var seen by rememberSaveable(form.id) { mutableIntStateOf(form.refusals) }
    LaunchedEffect(form.refusals) {
        if (form.refusals == seen) return@LaunchedEffect
        seen = form.refusals
        form.problem?.field?.let { focus.getValue(it).requestFocus() }
    }

    fun problemOf(field: CustomProviderField) = form.problem?.takeIf { it.field == field }?.text

    fun at(field: CustomProviderField) = Modifier.focusRequester(focus.getValue(field))

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Field(CustomProviderTexts.NAME, problemOf(CustomProviderField.Name)) {
            FormField(
                value = form.draft.name,
                onChange = { viewModel.setName(form.id, it.take(MAX_CUSTOM_PROVIDER_NAME)) },
                label = CustomProviderTexts.NAME,
                placeholder = CustomProviderTexts.NAME_PLACEHOLDER,
                error = problemOf(CustomProviderField.Name),
                modifier = at(CustomProviderField.Name),
                singleLine = true,
            )
        }
        if (form.editing) {
            Field(CustomProviderTexts.ADDRESS, help = CustomProviderTexts.ADDRESS_LOCKED) {
                Text(
                    form.draft.address,
                    color = MaterialTheme.colorScheme.onBackground,
                    fontFamily = BraidMonoFont,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                )
            }
        } else {
            Field(CustomProviderTexts.ADDRESS, problemOf(CustomProviderField.Address), CustomProviderTexts.ADDRESS_HELP) {
                FormField(
                    value = form.draft.address,
                    onChange = { viewModel.setAddress(it.take(MAX_CUSTOM_PROVIDER_ADDRESS)) },
                    label = CustomProviderTexts.ADDRESS,
                    placeholder = CustomProviderTexts.ADDRESS_PLACEHOLDER,
                    error = problemOf(CustomProviderField.Address),
                    modifier = at(CustomProviderField.Address),
                    singleLine = true,
                    keyboard = PLAIN.copy(keyboardType = KeyboardType.Uri),
                )
            }
        }
        Models(form, problemOf(CustomProviderField.Models), at(CustomProviderField.Models), viewModel)
        if (!form.editing) {
            Field(CustomProviderTexts.KEY, problemOf(CustomProviderField.Key)) {
                SecretKeyField(
                    value = form.key.value,
                    onValueChange = viewModel::setKey,
                    description = CustomProviderTexts.KEY,
                    onDone = { viewModel.submit(form.id) },
                    modifier = at(CustomProviderField.Key),
                    placeholder = CustomProviderTexts.KEY_PLACEHOLDER,
                    enabled = canSave,
                    shape = FieldShape,
                    minHeight = 48.dp,
                    invalid = problemOf(CustomProviderField.Key) != null,
                )
            }
        }
        form.problem?.takeIf { it.field == null }?.let { Problem(it.text) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ProvidersButton(
                label =
                    when {
                        form.editing -> if (form.saving) CustomProviderTexts.SAVING else CustomProviderTexts.SAVE
                        form.saving -> CustomProviderTexts.ADDING
                        else -> CustomProviderTexts.SUBMIT
                    },
                tone = ButtonTone.Primary,
                onClick = { viewModel.submit(form.id) },
                enabled = !form.saving && (form.editing || canSave),
            )
            if (onCancel != null) {
                ProvidersButton(CustomProviderTexts.CANCEL, ButtonTone.Ghost, onClick = onCancel, enabled = !form.saving)
            }
        }
    }
}

/** Os modelos, um por linha: o identificador e, embaixo, o nome; "Tirar" some quando só resta um. */
@Composable
private fun Models(
    form: CustomProviderForm,
    problem: String?,
    first: Modifier,
    viewModel: CustomProvidersViewModel,
) {
    val models = form.draft.models
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Label(CustomProviderTexts.MODELS)
        Help(CustomProviderTexts.MODELS_HELP)
        models.forEachIndexed { index, model ->
            ModelRow(
                model = model,
                position = index + 1,
                error = problem?.takeIf { index == 0 || model.invalidId() },
                modifier = if (index == 0) first else Modifier,
                onChange = { viewModel.setModel(form.id, it) },
                onRemove = if (models.size > 1) ({ viewModel.removeModel(form.id, model.row) }) else null,
            )
        }
        problem?.let { Problem(it) }
        if (models.size < MAX_CUSTOM_PROVIDER_MODELS) {
            EditorialActionButton(
                label = CustomProviderTexts.ADD_MODEL,
                enabled = true,
                icon = BraidIcons.plus,
                onClick = { viewModel.addModel(form.id) },
            )
        }
    }
}

@Composable
private fun ModelRow(
    model: DraftModel,
    position: Int,
    error: String?,
    modifier: Modifier,
    onChange: (DraftModel) -> Unit,
    onRemove: (() -> Unit)?,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FormField(
                value = model.id,
                onChange = { onChange(model.copy(id = it.take(MAX_CUSTOM_MODEL_ID))) },
                label = "${CustomProviderTexts.MODEL_ID} $position",
                placeholder = CustomProviderTexts.MODEL_ID,
                error = error,
                modifier = modifier,
                singleLine = true,
                keyboard = PLAIN,
            )
            FormField(
                value = model.name,
                onChange = { onChange(model.copy(name = it.take(MAX_CUSTOM_MODEL_NAME))) },
                label = "${CustomProviderTexts.MODEL_NAME} $position",
                placeholder = CustomProviderTexts.MODEL_NAME,
                error = null,
                modifier = Modifier,
                singleLine = true,
            )
        }
        if (onRemove != null) {
            Box(
                Modifier
                    .size(48.dp)
                    .clip(EditorialCorner)
                    .clickable(role = Role.Button, onClick = onRemove)
                    .semantics { contentDescription = CustomProviderTexts.removeModel(position) },
                contentAlignment = Alignment.Center,
            ) {
                SvgIcon(BraidIcons.close, size = 16.dp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun Field(
    label: String,
    problem: String? = null,
    help: String? = null,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Label(label)
        content()
        problem?.let { Problem(it) }
        help?.let { Help(it) }
    }
}

@Composable
private fun Label(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
}

@Composable
private fun Help(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
}

@Composable
private fun Problem(text: String) {
    Text(
        text,
        Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
