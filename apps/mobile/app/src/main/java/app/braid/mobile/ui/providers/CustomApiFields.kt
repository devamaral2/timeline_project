package app.braid.mobile.ui.providers

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.providers.CustomApiDraft
import app.braid.mobile.domain.providers.CustomApiField
import app.braid.mobile.domain.providers.CustomApiFormat
import app.braid.mobile.domain.providers.CustomApiTexts
import app.braid.mobile.domain.providers.CustomModelDraft
import app.braid.mobile.domain.providers.MAX_CUSTOM_API_MODELS
import app.braid.mobile.domain.providers.MAX_CUSTOM_API_NAME
import app.braid.mobile.domain.providers.MAX_CUSTOM_API_URL
import app.braid.mobile.domain.providers.MAX_CUSTOM_MODEL_TEXT
import app.braid.mobile.domain.providers.MAX_TOKENS_DIGITS
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.ui.agents.FormField
import app.braid.mobile.ui.secret.SecretKeyField

/** O que o formulário de uma API personalizada pede à página. */
internal data class CustomApiFormActions(
    val onChange: (CustomApiDraft) -> Unit,
    val onTypeKey: (String) -> Unit,
    val onSave: () -> Unit,
    val onCancel: () -> Unit,
)

/** Um endereço ou um id: sem correção e sem maiúscula no começo. */
private val PlainKeyboard = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)

/** O cadastro de uma API personalizada (ADR 0098), como o `custom-api-form.tsx` do web, para adicionar ou editar. */
@Composable
internal fun CustomApiFields(
    form: CustomApiForm,
    /** Sem o vault não há como salvar a chave. */
    canSaveKey: Boolean,
    actions: CustomApiFormActions,
) {
    val draft = form.draft
    val anthropic = draft.format == CustomApiFormat.Anthropic
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        withFrameNanos {}
        first.requestFocus()
    }
    Column(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        if (form.creating) FormTitle(CustomApiTexts.NEW_TITLE)
        TypedField(
            form,
            CustomApiField.Name,
            CustomApiTexts.NAME_FIELD,
            draft.name,
            placeholder = CustomApiTexts.NAME_PLACEHOLDER,
            maxLength = MAX_CUSTOM_API_NAME,
            keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.focusRequester(first),
        ) { actions.onChange(draft.copy(name = it)) }
        if (form.creating) {
            TypedField(
                form,
                CustomApiField.BaseUrl,
                CustomApiTexts.URL_FIELD,
                draft.baseUrl,
                placeholder = CustomApiTexts.URL_PLACEHOLDER,
                maxLength = MAX_CUSTOM_API_URL,
                keyboard = PlainKeyboard.copy(keyboardType = KeyboardType.Uri),
                help = if (anthropic) CustomApiTexts.URL_HELP_ANTHROPIC else CustomApiTexts.URL_HELP_OPENAI,
            ) { actions.onChange(draft.copy(baseUrl = it)) }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FieldLabel(CustomApiTexts.URL_FIELD)
                Text(
                    draft.baseUrl.removePrefix("https://"),
                    color = MaterialTheme.colorScheme.onBackground,
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                )
                Help(CustomApiTexts.URL_FIXED)
            }
        }
        Column {
            FieldLabel(CustomApiTexts.FORMAT_FIELD)
            Column(Modifier.padding(top = 4.dp).selectableGroup()) {
                for (format in CustomApiFormat.entries) {
                    val on = format == draft.format
                    ChoiceRow(
                        format.label,
                        Modifier.selectable(selected = on, role = Role.RadioButton) { actions.onChange(draft.copy(format = format)) },
                    ) { RadioButton(selected = on, onClick = null) }
                }
            }
            if (anthropic) {
                CheckRow(CustomApiTexts.BEARER, draft.authHeader) { actions.onChange(draft.copy(authHeader = it)) }
            } else {
                Help(CustomApiTexts.BEARER_ALWAYS)
            }
        }
        Models(form, actions)
        if (form.creating) KeyField(form, canSaveKey, actions)
        form.failure?.let { ErrorText(it) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ProvidersButton(
                when {
                    form.saving -> CustomApiTexts.SAVING
                    form.creating -> CustomApiTexts.CREATE
                    else -> CustomApiTexts.SAVE
                },
                ButtonTone.Primary,
                onClick = actions.onSave,
                enabled = !form.saving,
            )
            ProvidersButton(CustomApiTexts.CANCEL, ButtonTone.Ghost, onClick = actions.onCancel, enabled = !form.saving)
        }
    }
}

@Composable
private fun Models(
    form: CustomApiForm,
    actions: CustomApiFormActions,
) {
    val draft = form.draft

    fun change(
        position: Int,
        model: CustomModelDraft,
    ) = actions.onChange(draft.copy(models = draft.models.mapIndexed { index, old -> if (index == position) model else old }))
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FieldLabel(CustomApiTexts.MODELS_FIELD)
            Help(CustomApiTexts.MODELS_HELP)
        }
        draft.models.forEachIndexed { position, model ->
            // A posição é a identidade: os modelos não trocam de lugar, e tudo o que se digita vem do rascunho.
            key(position) {
                ModelFields(
                    form,
                    position,
                    model,
                    onChange = { change(position, it) },
                    onRemove =
                        if (draft.models.size > 1) {
                            { actions.onChange(draft.copy(models = draft.models.filterIndexed { index, _ -> index != position })) }
                        } else {
                            null
                        },
                )
            }
        }
        if (draft.models.size < MAX_CUSTOM_API_MODELS) {
            ProvidersButton(
                CustomApiTexts.ADD_MODEL,
                ButtonTone.Ghost,
                onClick = { actions.onChange(draft.copy(models = draft.models + CustomModelDraft())) },
                icon = BraidIcons.plus,
            )
        }
    }
}

@Composable
private fun ModelFields(
    form: CustomApiForm,
    position: Int,
    model: CustomModelDraft,
    onChange: (CustomModelDraft) -> Unit,
    /** Nulo no único modelo: a API precisa de um. */
    onRemove: (() -> Unit)?,
) {
    val scheme = MaterialTheme.colorScheme
    var more by remember { mutableStateOf(false) }
    val hidden = form.problem?.takeIf { it.model == position && it.field != CustomApiField.ModelId }
    // O problema está num campo escondido: ele abre para o foco chegar lá.
    LaunchedEffect(hidden) { if (hidden != null) more = true }
    Hairline()
    Column(Modifier.padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                CustomApiTexts.modelTitle(position + 1),
                Modifier.weight(1f).semantics { heading() },
                color = scheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
            )
            if (onRemove != null) {
                Box(
                    Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClick = onRemove)
                        .semantics { contentDescription = CustomApiTexts.removeModel(position + 1) },
                    contentAlignment = Alignment.Center,
                ) { SvgIcon(BraidIcons.close, size = 18.dp, color = scheme.onSurfaceVariant) }
            }
        }
        TypedField(
            form,
            CustomApiField.ModelId,
            CustomApiTexts.MODEL_ID,
            model.id,
            placeholder = CustomApiTexts.MODEL_ID_PLACEHOLDER,
            maxLength = MAX_CUSTOM_MODEL_TEXT,
            keyboard = PlainKeyboard,
            position = position,
        ) { onChange(model.copy(id = it)) }
        TypedField(
            form,
            null,
            CustomApiTexts.MODEL_NAME,
            model.name,
            placeholder = CustomApiTexts.MODEL_NAME_PLACEHOLDER,
            maxLength = MAX_CUSTOM_MODEL_TEXT,
            keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            position = position,
        ) { onChange(model.copy(name = it)) }
        Column {
            CheckRow(CustomApiTexts.REASONING, model.reasoning) { onChange(model.copy(reasoning = it)) }
            CheckRow(CustomApiTexts.IMAGES, model.images) { onChange(model.copy(images = it)) }
            Row(
                Modifier
                    .heightIn(min = 44.dp)
                    .toggleable(value = more, role = Role.Button) { more = it }
                    .semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SvgIcon(BraidIcons.chevronDown, Modifier.rotate(if (more) 180f else 0f), size = 16.dp, color = scheme.onSurfaceVariant)
                Text(CustomApiTexts.MORE_OPTIONS, color = scheme.onSurfaceVariant, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        if (more) {
            val numbers = KeyboardOptions(keyboardType = KeyboardType.Number)
            TypedField(
                form,
                CustomApiField.ContextWindow,
                CustomApiTexts.CONTEXT_WINDOW,
                model.contextWindow,
                maxLength = MAX_TOKENS_DIGITS,
                keyboard = numbers,
                position = position,
            ) { onChange(model.copy(contextWindow = it)) }
            TypedField(
                form,
                CustomApiField.MaxTokens,
                CustomApiTexts.MAX_TOKENS,
                model.maxTokens,
                maxLength = MAX_TOKENS_DIGITS,
                keyboard = numbers,
                position = position,
            ) { onChange(model.copy(maxTokens = it)) }
        }
    }
}

@Composable
private fun KeyField(
    form: CustomApiForm,
    canSaveKey: Boolean,
    actions: CustomApiFormActions,
) {
    val wrong = form.problem?.takeIf { it.field == CustomApiField.Key }
    val focus = remember { FocusRequester() }
    LaunchedEffect(wrong) { if (wrong != null) focus.requestFocus() }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FieldLabel(CustomApiTexts.KEY_FIELD)
        SecretKeyField(
            value = form.key.value,
            onValueChange = actions.onTypeKey,
            description = CustomApiTexts.KEY_FIELD,
            onDone = actions.onSave,
            modifier = Modifier.focusRequester(focus),
            placeholder = ProvidersTexts.KEY_PLACEHOLDER,
            enabled = canSaveKey,
            shape = RoundedCornerShape(8.dp),
            minHeight = 48.dp,
            invalid = wrong != null,
        )
        wrong?.let { ErrorText(it.text) }
        Help(CustomApiTexts.KEY_HELP)
    }
}

/** Um campo com o rótulo em cima e, embaixo, o problema e a ajuda. O campo do problema recebe o foco. */
@Composable
private fun TypedField(
    form: CustomApiForm,
    /** Nulo no campo que nunca tem problema. */
    field: CustomApiField?,
    label: String,
    value: String,
    maxLength: Int,
    keyboard: KeyboardOptions,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    help: String? = null,
    position: Int? = null,
    onChange: (String) -> Unit,
) {
    val wrong = form.problem?.takeIf { field != null && it.field == field && it.model == position }
    val focus = remember { FocusRequester() }
    LaunchedEffect(wrong) {
        if (wrong == null) return@LaunchedEffect
        withFrameNanos {}
        focus.requestFocus()
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FieldLabel(label)
        FormField(
            value = value,
            onChange = { onChange(it.take(maxLength)) },
            label = label,
            placeholder = placeholder,
            error = wrong?.text,
            modifier = modifier.fillMaxWidth().focusRequester(focus),
            singleLine = true,
            keyboard = keyboard,
        )
        wrong?.let { ErrorText(it.text) }
        help?.let { Help(it) }
    }
}

@Composable
private fun CheckRow(
    label: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit,
) {
    ChoiceRow(label, Modifier.toggleable(value = checked, role = Role.Checkbox, onValueChange = onChange)) {
        Checkbox(checked = checked, onCheckedChange = null)
    }
}

@Composable
private fun ChoiceRow(
    label: String,
    modifier: Modifier,
    control: @Composable () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).then(modifier),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        control()
        Text(label, color = MaterialTheme.colorScheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp)
    }
}

@Composable
private fun FormTitle(text: String) {
    Text(
        text,
        Modifier.semantics { heading() },
        color = MaterialTheme.colorScheme.onBackground,
        fontSize = 16.sp,
        lineHeight = 24.sp,
        fontWeight = FontWeight.SemiBold,
    )
}

@Composable
private fun FieldLabel(text: String) {
    Text(
        text,
        color = MaterialTheme.colorScheme.onBackground,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
    )
}

@Composable
private fun Help(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
}

@Composable
private fun ErrorText(text: String) {
    Text(
        text,
        Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
