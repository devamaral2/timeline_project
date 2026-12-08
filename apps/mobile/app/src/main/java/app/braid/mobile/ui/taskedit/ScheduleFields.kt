package app.braid.mobile.ui.taskedit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduleFrequency
import app.braid.mobile.domain.task.ScheduleMode
import app.braid.mobile.domain.task.switchedSchedule
import app.braid.mobile.domain.timeline.shortDate

private val MODES = listOf(ScheduleMode.Once to "Uma vez", ScheduleMode.Repeat to "Repetir", ScheduleMode.Cron to "Cron")

private val FREQUENCIES =
    listOf(
        ScheduleFrequency.Hourly to "Por hora",
        ScheduleFrequency.Daily to "Por dia",
        ScheduleFrequency.Weekly to "Por semana",
        ScheduleFrequency.Monthly to "Por mês",
    )

private const val CRON_HELP = "minuto · hora · dia · mês · dia da semana. Ex.: 0 7 * * 1-5"
private const val EXPRESSION_MAX = 500
private const val LOCKED_ALPHA = 0.6f

/**
 * Os campos do agendamento (o `ScheduleFields` do web): uma vez, repetir ou expressão cron. [error] é o que impede
 * salvar e aparece embaixo dos campos. Sem [enabled] (gravando), nenhum aceita toque.
 */
@Composable
internal fun ScheduleFields(
    value: Schedule,
    error: String?,
    onChange: ((Schedule) -> Schedule) -> Unit,
    enabled: Boolean = true,
) {
    var dateOpen by rememberSaveable { mutableStateOf(false) }
    var timeOpen by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.alpha(if (enabled) 1f else LOCKED_ALPHA), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        ModeChoice(value.mode, enabled) { mode -> onChange { switchedSchedule(it.copy(mode = mode)) } }
        if (value.mode == ScheduleMode.Repeat) RepeatFields(value, enabled, onChange)
        if (value.mode == ScheduleMode.Once) {
            EditRow("Data") {
                val text = if (value.date.isEmpty()) "Escolher o dia" else dayText(value.date)
                PickerButton(
                    text = text,
                    empty = value.date.isEmpty(),
                    description = "Data: $text",
                    invalid = false,
                    onClick = { dateOpen = true },
                    enabled = enabled,
                )
            }
        }
        if (value.mode == ScheduleMode.Cron) {
            EditRow("Expressão cron") {
                FormField(
                    value = value.expression,
                    onChange = { text -> onChange { it.copy(expression = text.take(EXPRESSION_MAX)) } },
                    label = "Expressão cron",
                    enabled = enabled,
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = BraidMonoFont),
                    keyboardOptions =
                        KeyboardOptions(
                            capitalization = KeyboardCapitalization.None,
                            autoCorrectEnabled = false,
                            keyboardType = KeyboardType.Ascii,
                        ),
                )
                Text(CRON_HELP, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
            }
        } else {
            EditRow("Hora") {
                PickerButton(
                    text = value.time.ifEmpty { "Hora" },
                    empty = value.time.isEmpty(),
                    description = "Hora: ${value.time.ifEmpty { "sem hora" }}",
                    invalid = false,
                    onClick = { timeOpen = true },
                    enabled = enabled,
                )
            }
        }
        error?.let {
            Text(
                it,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                color = MaterialTheme.colorScheme.error,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
        }
    }
    if (dateOpen) {
        DatePickerSheet(
            value = value.date,
            onPick = { date ->
                dateOpen = false
                onChange { it.copy(date = date) }
            },
            onDismiss = { dateOpen = false },
        )
    }
    if (timeOpen) {
        TimePickerSheet(
            value = value.time,
            onPick = { time ->
                timeOpen = false
                onChange { it.copy(time = time) }
            },
            onDismiss = { timeOpen = false },
        )
    }
}

/** "14 set 2026"; uma data que o app não lê aparece como veio. */
private fun dayText(dayKey: String): String =
    runCatching { "${shortDate(dayKey).lowercase()} ${dayKey.substringBefore('-')}" }.getOrDefault(dayKey)

@Composable
private fun ModeChoice(
    current: ScheduleMode,
    enabled: Boolean,
    onPick: (ScheduleMode) -> Unit,
) {
    Row(
        Modifier
            .border(1.dp, MaterialTheme.colorScheme.outline, CircleShape)
            .padding(3.dp)
            .semantics { contentDescription = "Tipo de agendamento" },
    ) {
        MODES.forEach { (mode, label) ->
            val selected = current == mode
            Box(
                Modifier
                    .defaultMinSize(minWidth = 80.dp, minHeight = 42.dp)
                    .clip(CircleShape)
                    .background(if (selected) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent)
                    .semantics { this.selected = selected }
                    .clickable(enabled = enabled, role = Role.Button) { onPick(mode) }
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    color = MaterialTheme.colorScheme.onBackground,
                    fontSize = 14.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                )
            }
        }
    }
}

@Composable
private fun RepeatFields(
    value: Schedule,
    enabled: Boolean,
    onChange: ((Schedule) -> Schedule) -> Unit,
) {
    var frequencyOpen by rememberSaveable { mutableStateOf(false) }
    val frequency = FREQUENCIES.first { it.first == value.frequency }.second
    EditRow("Frequência") {
        PickerButton(
            text = frequency,
            empty = false,
            description = "Frequência: $frequency",
            invalid = false,
            onClick = { frequencyOpen = true },
            enabled = enabled,
        )
    }
    EditRow("Repetir a cada") {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            NumberField(
                value.interval,
                "Repetir a cada",
                invalid = false,
                modifier = Modifier.size(width = 96.dp, height = 48.dp),
                enabled = enabled,
            ) { interval -> onChange { it.copy(interval = interval) } }
            Text(
                scheduleUnit(value.frequency, value.interval),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 14.sp,
            )
        }
    }
    if (value.frequency == ScheduleFrequency.Weekly) {
        EditRow("Dias da semana") {
            WeekdayToggles(value.weekdays, enabled) { bit -> onChange { it.copy(weekdays = it.weekdays xor (1 shl bit)) } }
        }
    }
    if (value.frequency == ScheduleFrequency.Monthly) {
        EditRow("Dia do mês") {
            NumberField(
                value.monthDay,
                "Dia do mês",
                invalid = false,
                modifier = Modifier.size(width = 96.dp, height = 48.dp),
                enabled = enabled,
            ) { day -> onChange { it.copy(monthDay = day) } }
        }
    }
    if (frequencyOpen) {
        OptionSheet(
            description = "Frequência",
            options = FREQUENCIES.map { (option, label) -> Option(option, label, option == value.frequency) },
            onPick = { picked ->
                frequencyOpen = false
                onChange { switchedSchedule(it.copy(frequency = picked)) }
            },
            onDismiss = { frequencyOpen = false },
            leading = {},
        )
    }
}

/** A unidade ao lado do intervalo: "hora", "dias", "mês"… */
private fun scheduleUnit(
    frequency: ScheduleFrequency,
    interval: Int,
): String {
    val one = interval == 1
    return when (frequency) {
        ScheduleFrequency.Hourly -> if (one) "hora" else "horas"
        ScheduleFrequency.Daily -> if (one) "dia" else "dias"
        ScheduleFrequency.Weekly -> if (one) "semana" else "semanas"
        ScheduleFrequency.Monthly -> if (one) "mês" else "meses"
    }
}
