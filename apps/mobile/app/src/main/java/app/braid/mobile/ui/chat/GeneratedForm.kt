package app.braid.mobile.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.generativeui.UiBlock
import app.braid.mobile.domain.generativeui.UiField
import app.braid.mobile.domain.generativeui.UiFieldType
import app.braid.mobile.domain.generativeui.fieldLabel
import app.braid.mobile.domain.generativeui.formMessage
import app.braid.mobile.domain.generativeui.initialValue
import app.braid.mobile.domain.generativeui.isMissing
import app.braid.mobile.domain.generativeui.readableValue
import app.braid.mobile.ui.taskedit.DatePickerSheet
import app.braid.mobile.ui.taskedit.FormField
import app.braid.mobile.ui.taskedit.PickerButton
import app.braid.mobile.ui.taskedit.TimePickerSheet

private const val MAX_LENGTH = 500

/** Os campos que o agente pediu, preenchidos de uma vez: enviar monta a mensagem em texto que a pessoa escreveria. */
@Composable
internal fun GeneratedForm(
    form: UiBlock.Form,
    onSend: ((String) -> Unit)?,
) {
    // Guardado: a conversa é uma lista que descarta o que sai da tela, e o preenchido não pode sumir ao rolar.
    var edited by rememberSaveable(form) { mutableStateOf(mapOf<Int, List<String>>()) }
    var tried by rememberSaveable(form) { mutableStateOf(false) }
    val values = form.fields.mapIndexed { index, field -> field to (edited[index] ?: initialValue(field)) }

    fun send() {
        tried = true
        if (values.none { (field, value) -> isMissing(field, value) }) onSend?.invoke(formMessage(form.intent, values))
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        values.forEachIndexed { index, (field, value) ->
            val missing = tried && isMissing(field, value)
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Body(fieldLabel(field), weight = FontWeight.Medium)
                FieldControl(field, value, missing, enabled = onSend != null) { edited = edited + (index to it) }
                if (missing) Label("Preencha este campo.", color = MaterialTheme.colorScheme.error)
            }
        }
        ActionButton(form.submit, if (onSend == null) null else ::send, Modifier.fillMaxWidth(), primary = true)
    }
}

@Composable
private fun FieldControl(
    field: UiField,
    value: List<String>,
    missing: Boolean,
    enabled: Boolean,
    onChange: (List<String>) -> Unit,
) {
    when (field.type) {
        UiFieldType.Choice -> ChoiceControl(field, value, enabled, onChange)
        UiFieldType.Date -> DateControl(field, value.firstOrNull().orEmpty(), missing, enabled) { onChange(listOf(it)) }
        UiFieldType.Text, UiFieldType.Number ->
            FormField(
                value = value.firstOrNull().orEmpty(),
                onChange = { onChange(listOf(it.take(MAX_LENGTH))) },
                label = fieldLabel(field),
                invalid = missing,
                singleLine = true,
                enabled = enabled,
                keyboardOptions =
                    if (field.type == UiFieldType.Number) KeyboardOptions(keyboardType = KeyboardType.Decimal) else KeyboardOptions.Default,
            )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChoiceControl(
    field: UiField,
    chosen: List<String>,
    enabled: Boolean,
    onChange: (List<String>) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (option in field.options) {
            val on = option in chosen
            Box(
                Modifier
                    .heightIn(min = 44.dp)
                    .clip(CircleShape)
                    .background(if (on) tokens.brandSoft else scheme.background)
                    .border(1.dp, if (on) tokens.brand else scheme.outline, CircleShape)
                    .toggleable(value = on, enabled = enabled, role = Role.Checkbox) {
                        onChange(
                            when {
                                on -> chosen - option
                                field.many -> chosen + option
                                else -> listOf(option)
                            },
                        )
                    }.padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Body(option, weight = FontWeight.Medium, color = if (on) scheme.onBackground else scheme.onSurfaceVariant)
            }
        }
    }
}

/** O dia e, com [UiField.withTime], a hora: o valor é `2026-12-24` ou `2026-12-24T09:00`. */
@Composable
private fun DateControl(
    field: UiField,
    value: String,
    missing: Boolean,
    enabled: Boolean,
    onChange: (String) -> Unit,
) {
    val day = value.substringBefore('T')
    val time = value.substringAfter('T', "")
    var dayOpen by remember { mutableStateOf(false) }
    var timeOpen by remember { mutableStateOf(false) }
    val dayText = readableValue(field.copy(withTime = false), listOf(day))

    fun change(
        nextDay: String,
        nextTime: String,
    ) = onChange(if (field.withTime) "${nextDay}T$nextTime" else nextDay)

    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        PickerButton(
            text = dayText.ifEmpty { "Data" },
            empty = dayText.isEmpty(),
            description = "${field.label}: ${dayText.ifEmpty { "sem data" }}",
            invalid = missing && dayText.isEmpty(),
            onClick = { dayOpen = true },
            enabled = enabled,
        )
        if (field.withTime) {
            PickerButton(
                text = time.ifEmpty { "Hora" },
                empty = time.isEmpty(),
                description = "${field.label}, hora: ${time.ifEmpty { "sem hora" }}",
                invalid = missing && time.isEmpty(),
                onClick = { timeOpen = true },
                enabled = enabled,
            )
        }
    }
    if (dayOpen) {
        DatePickerSheet(
            value = day,
            onPick = {
                dayOpen = false
                change(it, time)
            },
            onDismiss = { dayOpen = false },
        )
    }
    if (timeOpen) {
        TimePickerSheet(
            value = time,
            onPick = {
                timeOpen = false
                change(day, it)
            },
            onDismiss = { timeOpen = false },
        )
    }
}
