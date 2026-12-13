package app.braid.mobile.ui.threads

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.domain.thread.SituationChoice
import app.braid.mobile.domain.thread.situationChoices
import app.braid.mobile.ui.tasks.ChoiceOption
import app.braid.mobile.ui.tasks.ChoiceSheet

/** Os ícones do lucide-react que o seletor da situação usa, na grade de 24 (`Eye`, `CircleCheck`, `Circle`); `Clock` é o de `BraidIcons`. */
private object SituationIcons {
    val eye =
        listOf(
            SvgPart("M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"),
            SvgPart(svgCircle(12f, 12f, 3f)),
        )
    val circleCheck = listOf(SvgPart(svgCircle(12f, 12f, 10f)), SvgPart("m9 12 2 2 4-4"))
    val circle = listOf(SvgPart(svgCircle(12f, 12f, 10f)))
}

private fun SituationChoice.icon(): List<SvgPart> =
    when (this) {
        SituationChoice.AwaitingReview -> SituationIcons.eye
        SituationChoice.Reserved -> BraidIcons.clock
        SituationChoice.Finished -> SituationIcons.circleCheck
        SituationChoice.None -> SituationIcons.circle
    }

/** O ícone da situação, no botão do seletor e na lista. */
@Composable
internal fun SituationGlyph(choice: SituationChoice) {
    SvgIcon(choice.icon(), size = 18.dp, color = MaterialTheme.colorScheme.onSurfaceVariant, strokeWidth = 1.75f)
}

/**
 * A lista de escolha da situação da thread: a folha do seletor do status da tarefa (`ChoiceSheet`), com a situação atual marcada.
 * Quem abre decide o que gravar; o ViewModel não grava a que já está.
 */
@Composable
internal fun ThreadSituationSheet(
    kind: String,
    current: SituationChoice,
    onPick: (SituationChoice) -> Unit,
    onDismiss: () -> Unit,
) {
    ChoiceSheet(description = "Situação da thread", onDismiss = onDismiss) {
        situationChoices(kind).forEach { option ->
            ChoiceOption(name = option.label, selected = option.choice == current, onClick = { onPick(option.choice) }) {
                SituationGlyph(option.choice)
            }
        }
    }
}
