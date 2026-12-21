package app.braid.mobile.ui.computer

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.agentrun.RunComputer
import app.braid.mobile.domain.agentrun.RunComputerState
import app.braid.mobile.domain.computer.ComputerPower
import app.braid.mobile.domain.computer.ComputerTexts
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.settings.SettingsIcons

/** O que a conversa diz do computador que a execução pediu (ADR 0064): ligando, esperando vaga ou que não ligou. */
@Composable
fun ComputerNotice(
    computer: RunComputer,
    runId: String,
    modifier: Modifier = Modifier,
) {
    when (computer.state) {
        RunComputerState.Waking -> NoticeText(ComputerTexts.NOTICE_WAKING, modifier)
        RunComputerState.Waiting ->
            NoticeText("${ComputerTexts.waiting(computer.awake, computer.max)} ${ComputerTexts.NOTICE_RUN_RESUMES}", modifier)
        RunComputerState.StartFailed -> StartFailed(runId, modifier)
    }
}

/** O pedido de ligar de novo, a partir da conversa: acompanha até ligar. */
@Composable
private fun StartFailed(
    runId: String,
    modifier: Modifier,
    viewModel: ComputerNoticeViewModel = hiltViewModel(key = "computer-notice-$runId"),
) {
    val power by viewModel.power.collectAsStateWithLifecycle()
    LifecycleStartEffect(viewModel) {
        viewModel.setVisible(true)
        onStopOrDispose { viewModel.setVisible(false) }
    }
    val text =
        when (val current = power) {
            null -> ComputerTexts.NOTICE_START_FAILED
            ComputerPower.Failed -> ComputerTexts.NOTICE_RETRY_FAILED
            ComputerPower.Ready -> ComputerTexts.NOTICE_RETRY_READY
            is ComputerPower.Waiting -> ComputerTexts.waiting(current.awake, current.max)
            ComputerPower.Checking, ComputerPower.Waking -> ComputerTexts.NOTICE_WAKING
        }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NoticeText(text)
        if (power == null || power == ComputerPower.Failed) {
            EditorialActionButton(label = ComputerTexts.RETRY, enabled = true, onClick = viewModel::retry)
        }
    }
}

@Composable
private fun NoticeText(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text = text,
        modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** O atalho da conversa para a tela, enquanto a execução que a usa ainda roda (`ScreenShortcut.tsx`). */
@Composable
fun ScreenShortcut(
    waiting: Boolean,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val color = MaterialTheme.colorScheme.primary
    Row(
        modifier.clickable(role = Role.Button, onClick = onOpen).padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(SettingsIcons.monitor, size = 16.dp, color = color, modifier = Modifier.clearAndSetSemantics {})
        Text(
            text = if (waiting) ComputerTexts.SHORTCUT_WAITING else ComputerTexts.SHORTCUT,
            color = color,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }
}
