package app.braid.mobile.ui.picker

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.EffortControl
import app.braid.mobile.domain.chat.PickerSwitch
import app.braid.mobile.domain.chat.PickerSwitchId
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.request.ModelEffort

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/** O pé da folha: o esforço (degraus, "Pensar antes de responder" ou a frase fixa) e as chaves que a conexão tem. */
@Composable
internal fun EffortPanel(
    control: EffortControl,
    switches: List<PickerSwitch>,
    reduced: Boolean,
    onLevel: (ModelEffort) -> Unit,
    onThink: (Boolean) -> Unit,
    onSwitch: (PickerSwitchId, Boolean) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val hairline = braidTokens().hairline
    if (control is EffortControl.Text && control.text.isEmpty() && switches.isEmpty()) return
    Box(Modifier.fillMaxWidth().height(1.dp).background(hairline))
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
        when (control) {
            is EffortControl.Text ->
                if (control.text.isNotEmpty()) {
                    Box(Modifier.fillMaxWidth().heightIn(min = 60.dp), contentAlignment = Alignment.CenterStart) {
                        Text(control.text, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
                    }
                }
            is EffortControl.Steps -> Steps(control, reduced, onLevel)
            is EffortControl.Think -> SwitchRow(PickerTexts.THINK, PickerTexts.THINK_HINT, control.on, reduced, onThink)
        }
        switches.forEachIndexed { index, item ->
            if (index > 0 || control !is EffortControl.Text || control.text.isNotEmpty()) {
                Box(Modifier.fillMaxWidth().height(1.dp).background(hairline))
            }
            SwitchRow(item.label, item.hint, item.on, reduced) { onSwitch(item.id, it) }
        }
    }
}

/** Os degraus: barras que crescem do primeiro nível ao último, cheias até o que vale. */
@Composable
private fun Steps(
    control: EffortControl.Steps,
    reduced: Boolean,
    onLevel: (ModelEffort) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val chosen = control.levels.indexOf(control.chosen)
    Column(
        Modifier.padding(top = 10.dp).semantics { contentDescription = PickerTexts.EFFORT },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(PickerTexts.EFFORT, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            control.levels.forEachIndexed { index, level ->
                val on = level == control.chosen
                val height by animateDpAsState(
                    (6 + 22f * index / (control.levels.size - 1)).dp,
                    if (reduced) snap() else tween(Motion.DURATION_SLOW_MS, easing = EaseOut),
                    label = "effort-height",
                )
                val color by animateColorAsState(
                    if (index <= chosen) scheme.onBackground else scheme.outline,
                    if (reduced) snap() else tween(Motion.DURATION_FAST_MS),
                    label = "effort-color",
                )
                Column(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 64.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .selectable(selected = on, role = Role.RadioButton) { onLevel(level) }
                        .padding(bottom = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.Bottom),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(Modifier.fillMaxWidth().height(height).background(color, RoundedCornerShape(4.dp)))
                    Text(
                        level.label,
                        color = if (on) scheme.onBackground else scheme.onSurfaceVariant,
                        // Com os sete níveis o rótulo encolhe para caber.
                        fontSize = if (control.levels.size > 5) 11.sp else 12.sp,
                        lineHeight = 14.sp,
                        fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}

@Composable
private fun SwitchRow(
    label: String,
    hint: String,
    on: Boolean,
    reduced: Boolean,
    onChange: (Boolean) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val track by animateColorAsState(
        if (on) scheme.onBackground else scheme.outlineVariant,
        if (reduced) snap() else tween(Motion.DURATION_FAST_MS),
        label = "switch-track",
    )
    val knob by animateDpAsState(
        if (on) 21.dp else 3.dp,
        if (reduced) snap() else tween(Motion.SHEET_TOGGLE_MS, easing = EaseOut),
        label = "switch-knob",
    )
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .toggleable(value = on, role = Role.Switch, onValueChange = onChange),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = scheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
        Text(
            hint,
            Modifier.weight(1f),
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            textAlign = TextAlign.End,
        )
        Box(Modifier.size(44.dp, 26.dp).background(track, RoundedCornerShape(13.dp))) {
            Box(Modifier.offset(x = knob, y = 3.dp).size(20.dp).background(scheme.surface, CircleShape))
        }
    }
}
