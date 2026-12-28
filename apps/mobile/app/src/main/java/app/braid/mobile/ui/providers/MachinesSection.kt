package app.braid.mobile.ui.providers

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachineRow
import app.braid.mobile.domain.machines.MachineTexts
import app.braid.mobile.domain.machines.machineRow
import app.braid.mobile.ui.settings.SettingsIcons

private val PlateShape = RoundedCornerShape(10.dp)

/** O foco só pode ser pedido a quem já está na tela; se a linha saiu no meio do caminho, não há para onde levá-lo. */
private suspend fun FocusRequester.requestAfterFrame() {
    withFrameNanos {}
    runCatching { requestFocus() }
}

/**
 * "Computadores" (spec #501, ticket #527), como o `machines-section.tsx` do web: os computadores da pessoa, com se estão
 * ligados e o que cada um tem de cada programa, e o botão de remover (a confirmação é da página). Falhar aqui não derruba a
 * página: só esta seção mostra o erro.
 */
@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun MachinesSection(
    state: ProvidersUiState,
    onRemove: (String) -> Unit,
    onRetry: () -> Unit,
    onFocused: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val title = remember { FocusRequester() }
    val focus = state.machineFocus
    LaunchedEffect(focus) {
        if (focus != MachineFocus.Title) return@LaunchedEffect
        title.requestAfterFrame()
        onFocused()
    }
    Text(
        MachineTexts.TITLE,
        Modifier
            .padding(top = 32.dp, bottom = 8.dp)
            .focusRequester(title)
            .focusable()
            .semantics { heading() },
        color = scheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
    )
    when (val machines = state.machines) {
        MachinesState.Loading -> Message(MachineTexts.LOADING)
        MachinesState.Failed ->
            Column(Modifier.padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    MachineTexts.FAILED,
                    Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                    color = scheme.error,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
                ProvidersButton(MachineTexts.RETRY, ButtonTone.Outline, onClick = onRetry)
            }
        is MachinesState.Ready -> {
            if (machines.machines.isEmpty()) {
                Message(MachineTexts.EMPTY)
            } else {
                Column(Modifier.fillMaxWidth().semantics { contentDescription = MachineTexts.LIST_LABEL }) {
                    for (machine in machines.machines) {
                        key(machine.id) {
                            MachineItem(
                                machine,
                                machineRow(machine, state.now),
                                focus == MachineFocus.Remove(machine.id),
                                onRemove,
                                onFocused,
                            )
                        }
                    }
                }
            }
            // O web tem o botão "Adicionar este computador", que abre a instalação do programa dos modelos; o celular só diz onde.
            Message(ComputerModelTexts.INSTALL_ELSEWHERE)
        }
    }
}

@Composable
private fun Message(text: String) {
    Text(
        text,
        Modifier.padding(top = 4.dp, bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** Um computador: o nome, se está ligado, o sistema, a versão do app e o que ele tem de cada programa. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MachineItem(
    machine: Machine,
    row: MachineRow,
    takesFocus: Boolean,
    onRemove: (String) -> Unit,
    onFocused: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val remove = remember { FocusRequester() }
    LaunchedEffect(takesFocus) {
        if (!takesFocus) return@LaunchedEffect
        remove.requestAfterFrame()
        onFocused()
    }
    Hairline()
    Row(
        Modifier.fillMaxWidth().padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(40.dp).background(scheme.surface, PlateShape).border(1.dp, scheme.outlineVariant, PlateShape),
            contentAlignment = Alignment.Center,
        ) {
            SvgIcon(SettingsIcons.monitor, size = 22.dp, color = scheme.onBackground)
        }
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(row.name, color = scheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                val dot = Modifier.size(8.dp)
                Box(
                    if (row.online) dot.background(tokens.brand, CircleShape) else dot.border(1.dp, scheme.onSurfaceVariant, CircleShape),
                )
                Text(
                    row.status,
                    color = if (row.online) scheme.onBackground else scheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
            Text("${row.os}, ${row.appVersion}", color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                for (program in row.programs) {
                    Text(program, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
                }
            }
        }
        ProvidersButton(
            MachineTexts.REMOVE,
            ButtonTone.Ghost,
            onClick = { onRemove(machine.id) },
            modifier = Modifier.focusRequester(remove),
            description = MachineTexts.removeLabel(row.name),
        )
    }
}
