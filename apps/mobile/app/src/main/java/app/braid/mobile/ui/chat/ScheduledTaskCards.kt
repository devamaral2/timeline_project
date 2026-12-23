package app.braid.mobile.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.request.RequestScheduledTask
import app.braid.mobile.domain.task.AWAITING_ACTIVATION_NAME
import app.braid.mobile.ui.taskedit.ActivateButton
import app.braid.mobile.ui.taskedit.ActivationFailure
import app.braid.mobile.ui.taskedit.ScheduledActivation

/**
 * O cartão de cada tarefa agendada que a resposta criou ou alterou (`scheduled-task-cards.tsx` do web). A criada pelo agente
 * aguarda ativação (ADR 0081): o cartão diz isso, não promete execução e tem o "Ativar", fora do toque que leva à thread dela.
 */
@Composable
internal fun ScheduledTaskCards(
    tasks: List<RequestScheduledTask>,
    activations: Map<String, ScheduledActivation>,
    links: ChatEntityLinks,
    onOpened: () -> Unit,
    onActivate: (String) -> Unit,
) {
    if (tasks.isEmpty()) return
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(top = 10.dp).semantics { contentDescription = "Tarefas agendadas desta resposta" }) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
        for (task in tasks) {
            val activation = activations[task.id]
            val activated = activation?.activated == true
            val waiting = task.awaitingActivation && !activated
            val open = links.openThread?.let { openThread -> { openThread(task.id) } }
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 48.dp)
                        .then(
                            if (open != null) {
                                Modifier.clickable(role = Role.Button) {
                                    open()
                                    onOpened()
                                }
                            } else {
                                Modifier
                            },
                        ).padding(vertical = 8.dp)
                        .semantics(mergeDescendants = true) {},
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                        SvgIcon(BraidIcons.clock, size = 15.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.8f)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        Text(
                            when {
                                waiting -> AWAITING_ACTIVATION_NAME
                                activated -> "Tarefa agendada ativada"
                                else -> "Tarefa agendada criada"
                            },
                            color = if (waiting) braidTokens().warning else scheme.onSurfaceVariant,
                            fontFamily = BraidMonoFont,
                            fontSize = 11.5.sp,
                            lineHeight = 16.sp,
                        )
                        Text(
                            task.name,
                            color = scheme.onBackground,
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (waiting) {
                    ActivateButton(
                        activating = activation?.activating == true,
                        onClick = { onActivate(task.id) },
                        description = "Ativar ${task.name}",
                        minHeight = 40.dp,
                    )
                }
            }
            activation?.failure?.let { ActivationFailure(it) }
        }
    }
}
