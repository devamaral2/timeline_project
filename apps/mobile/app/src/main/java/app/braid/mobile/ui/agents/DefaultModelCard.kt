package app.braid.mobile.ui.agents

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.providers.CurrentModel
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.ui.providers.ButtonTone
import app.braid.mobile.ui.providers.ProvidersButton
import app.braid.mobile.ui.providers.TRIANGLE_ICON

private val CardCorner = RoundedCornerShape(14.dp)

/**
 * O modelo padrão da pessoa (o que vale para a conversa e para o agente sem modelo próprio) e o saldo grátis, no topo de
 * "Agentes". Sem a leitura o cartão não aparece e o resto da tela segue. Sem modelo para escolher, o aviso leva a "Provedores".
 */
@Composable
internal fun DefaultModelCard(
    state: AgentsUiState,
    viewModel: AgentsViewModel,
    onOpenProviders: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val card = state.card
    if (card != null) {
        val change: @Composable (Modifier) -> Unit = { modifier ->
            if (state.pickable) {
                ProvidersButton(
                    if (state.savingModel) ProvidersTexts.CHANGING else ProvidersTexts.CHANGE,
                    ButtonTone.Outline,
                    onClick = viewModel::openDefaultPicker,
                    modifier = modifier,
                    description = ProvidersTexts.CHANGE_MODEL,
                )
            } else if (card is CurrentModel.Warning) {
                ProvidersButton(ProvidersTexts.TITLE, ButtonTone.Outline, onClick = onOpenProviders, modifier = modifier)
            }
        }
        when (card) {
            is CurrentModel.Warning ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .border(1.dp, scheme.outlineVariant, CardCorner)
                        .padding(16.dp)
                        .semantics { contentDescription = ProvidersTexts.IN_USE },
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    SvgIcon(TRIANGLE_ICON, Modifier.padding(top = 2.dp), size = 20.dp, color = braidTokens().warning)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        ModelName(card.title)
                        ModelDetail(card.text)
                        change(Modifier.padding(top = 10.dp))
                    }
                }
            is CurrentModel.Model ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .background(scheme.surface, CardCorner)
                        .border(1.dp, scheme.outline, CardCorner)
                        .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(
                        Modifier.weight(1f).semantics(mergeDescendants = true) {},
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(8.dp).background(braidTokens().brand, CircleShape))
                            ModelDetail(ProvidersTexts.IN_USE)
                        }
                        ModelName(card.name)
                        ModelDetail(card.detail)
                    }
                    change(Modifier)
                }
        }
    }
    if (state.modelFailed) {
        Text(
            ProvidersTexts.MODEL_FAILED,
            Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Assertive },
            color = scheme.error,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }
    state.freeLeft?.let {
        Text(
            it,
            Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp),
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }
}

@Composable
private fun ModelName(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold)
}

@Composable
private fun ModelDetail(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
}
