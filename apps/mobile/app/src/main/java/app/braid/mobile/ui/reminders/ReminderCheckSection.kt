package app.braid.mobile.ui.reminders

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.reminder.ReminderGate
import app.braid.mobile.domain.reminder.isOpen
import app.braid.mobile.domain.reminder.lastDeliveryText
import app.braid.mobile.domain.reminder.missingGates
import app.braid.mobile.domain.reminder.nextReminderText
import java.time.ZoneId

/** O que cada ajuste é e o que fazer quando falta. O nome do app é o que as listas do sistema mostram. */
private val ReminderGate.title: String
    get() =
        when (this) {
            ReminderGate.Notifications -> "Notificações"
            ReminderGate.Channel -> "Categoria Lembretes"
            ReminderGate.FullScreen -> "Notificações em tela cheia"
            ReminderGate.Overlay -> "Aparecer sobre outros apps"
            ReminderGate.Battery -> "Bateria sem restrição"
            ReminderGate.ExactAlarm -> "Alarmes e lembretes"
            ReminderGate.DoNotDisturb -> "Não perturbe"
        }

private val ReminderGate.help: String
    get() =
        when (this) {
            ReminderGate.Notifications -> "Ligue as notificações do Agente pessoal."
            ReminderGate.Channel -> "Deixe a categoria em Alertar, com som, pop-up detalhado e conteúdo visível na tela de bloqueio."
            ReminderGate.FullScreen -> "Sem ela, o celular apagado mostra só um aviso comum."
            ReminderGate.Overlay ->
                "Procure Agente pessoal na lista. Se o botão vier bloqueado, abra os dados do app, toque em ⋮ e em " +
                    "Permitir configurações restritas."
            ReminderGate.Battery ->
                "Com restrição, o celular segura o lembrete até o app ser aberto. Em Samsung, deixe a bateria em Sem " +
                    "restrições e adicione o Agente pessoal em Aplicativos nunca suspensos."
            ReminderGate.ExactAlarm -> "Sem a permissão, o lembrete atrasa."
            ReminderGate.DoNotDisturb -> "O silêncio de agora cala até os alarmes. Deixe os alarmes passarem."
        }

/** A seção "Lembretes" de Configurações: cada ajuste do aparelho, o ensaio e como o último lembrete chegou. */
@Composable
fun ReminderCheckSection(
    modifier: Modifier = Modifier,
    viewModel: ReminderCheckViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    ReminderCheckContent(
        state = state,
        onGate = viewModel::openSettings,
        onTest = viewModel::test,
        modifier = modifier,
    )
}

@Composable
fun ReminderCheckContent(
    state: ReminderCheckUiState,
    onGate: (ReminderGate) -> Unit,
    onTest: () -> Unit,
    modifier: Modifier = Modifier,
    zone: ZoneId = ZoneId.systemDefault(),
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    val missing = state.device.missingGates().size
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.padding(start = 8.dp, top = 16.dp, bottom = 4.dp)) {
            Text(
                text = "Lembretes",
                modifier = Modifier.semantics { heading() },
                color = scheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Hint(
                when (missing) {
                    0 -> "Tudo ligado para o lembrete acender a tela."
                    1 -> "Falta 1 ajuste para o lembrete sempre acender a tela."
                    else -> "Faltam $missing ajustes para o lembrete sempre acender a tela."
                },
            )
        }
        Column(Modifier.fillMaxWidth().border(1.dp, scheme.outline, shape).padding(vertical = 4.dp)) {
            for (gate in ReminderGate.entries) GateRow(gate, open = state.device.isOpen(gate), onClick = { onGate(gate) })
        }
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .border(1.dp, scheme.outline, shape)
                .clickable(enabled = !state.testing, role = Role.Button, onClick = onTest)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = if (state.testing) "Bloqueie o celular: o teste chega em 15 segundos" else "Testar em 15 segundos",
                color = scheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 20.sp,
            )
        }
        Column(Modifier.padding(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Hint(nextReminderText(state.next, state.now, zone))
            lastDeliveryText(state.last, state.now, zone)?.let { Hint(it) }
        }
    }
}

@Composable
private fun GateRow(
    gate: ReminderGate,
    open: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { stateDescription = if (open) "Ligado" else "Falta ligar" }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(8.dp).background(if (open) tokens.success else tokens.warning, CircleShape))
        Column(Modifier.weight(1f)) {
            Text(text = gate.title, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp)
            if (!open) Hint(gate.help)
        }
        if (!open) Text("Ligar", color = scheme.primary, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun Hint(text: String) {
    Text(text = text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
}
