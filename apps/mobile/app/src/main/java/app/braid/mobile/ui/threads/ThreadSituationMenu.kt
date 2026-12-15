package app.braid.mobile.ui.threads

import androidx.compose.foundation.layout.Box
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.domain.thread.CHOOSABLE_SITUATIONS
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.ui.taskdetail.ChoiceChip

/** O ícone de cada situação: o círculo com ponto (Aguardando revisão), o marcador (Reservadas), a caixa de arquivo (Finalizadas) e o repetir (Rotinas). */
internal fun ThreadSituation.icon(): List<SvgPart> =
    when (this) {
        ThreadSituation.AwaitingReview -> BraidIcons.openMark
        ThreadSituation.Reserved -> BraidIcons.bookmark
        ThreadSituation.Finished -> BraidIcons.archive
        ThreadSituation.Routines -> BraidIcons.repeat
    }

/** O ícone da situação, no seletor do detalhe e no menu dele. */
@Composable
internal fun SituationGlyph(
    situation: ThreadSituation,
    size: Dp = 18.dp,
    color: Color = MaterialTheme.colorScheme.onSurfaceVariant,
) {
    SvgIcon(situation.icon(), size = size, color = color, strokeWidth = 1.75f)
}

/**
 * O seletor da situação do detalhe, sem borda: o ícone, o nome e o chevron, alinhado à margem do título, e o menu com as três
 * situações que a pessoa escolhe (Aguardando revisão, Reservadas, Finalizadas), a atual marcada.
 */
@Composable
internal fun ThreadSituationMenu(
    current: ThreadSituation,
    enabled: Boolean,
    onPick: (ThreadSituation) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    Box {
        ChoiceChip(
            description = "Situação: ${current.label}. Trocar situação da thread",
            enabled = enabled,
            onClick = { open = true },
        ) {
            SituationGlyph(current, color = MaterialTheme.colorScheme.onBackground)
            Text(current.label, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            CHOOSABLE_SITUATIONS.forEach { situation ->
                DropdownMenuItem(
                    text = { Text(situation.label, fontSize = 15.sp) },
                    leadingIcon = { SituationGlyph(situation) },
                    trailingIcon = {
                        if (situation == current) {
                            SvgIcon(BraidIcons.check, size = 16.dp, strokeWidth = 2f, modifier = Modifier.clearAndSetSemantics {})
                        }
                    },
                    onClick = {
                        open = false
                        onPick(situation)
                    },
                )
            }
        }
    }
}
