package app.braid.mobile.ui.tasks

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor

/** Uma aba da faixa: o [name] (só a aberta o escreve; o leitor de tela o diz sempre), o glifo e a contagem. */
internal class StatusTab<K>(
    val key: K,
    val name: String,
    val icon: List<SvgPart>,
    val iconStroke: Float,
    val count: Int,
)

/**
 * A faixa de abas por status de Tarefas e por situação de Execuções (spec "Deslizar com paradas"): a aba do sistema, com um fio
 * embaixo da faixa e um fio de 2 dp sob a aberta, sem pílula e sem fundo; altura 44, 16 dp entre as abas. Cada aba mostra o glifo
 * (18 dp) e a contagem; só a aberta escreve o nome, entre o glifo e a contagem. Uma aba aberta por vez. [landingKey] é a aba para
 * onde uma linha está indo: ela toma a cor da ação ([landingColor]) enquanto a linha fecha. O leitor de tela ouve "Reservadas, 3".
 */
@Composable
internal fun <K> StatusTabs(
    tabs: List<StatusTab<K>>,
    value: K,
    onChange: (K) -> Unit,
    modifier: Modifier = Modifier,
    landingKey: K? = null,
    landingColor: Color = Color.Unspecified,
) {
    Box(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            tabs.forEach { tab ->
                val open = tab.key == value
                val landing = landingKey != null && tab.key == landingKey
                StatusTabItem(
                    tab = tab,
                    open = open,
                    landingColor = if (landing) landingColor else Color.Unspecified,
                    onClick = { onChange(tab.key) },
                )
            }
        }
        Box(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .height(1.dp)
                .background(hairlineColor()),
        )
    }
}

@Composable
private fun <K> StatusTabItem(
    tab: StatusTab<K>,
    open: Boolean,
    landingColor: Color,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val base = if (open) scheme.onBackground else scheme.onSurfaceVariant
    val landing = landingColor != Color.Unspecified
    val tone by animateColorAsState(if (landing) landingColor else base, tween(Motion.SWIPE_SNAP_MS), label = "tab-tone")
    val countTone by animateColorAsState(
        if (landing) landingColor else braidTokens().faint,
        tween(Motion.SWIPE_SNAP_MS),
        label = "tab-count",
    )
    Box(
        Modifier
            .widthIn(min = 44.dp)
            .height(44.dp)
            .selectable(selected = open, role = Role.Tab, onClick = onClick)
            .clearAndSetSemantics { contentDescription = "${tab.name}, ${tab.count}" },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier.padding(bottom = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(tab.icon, size = 18.dp, color = tone, strokeWidth = tab.iconStroke)
            if (open) Text(tab.name, color = tone, fontSize = 14.sp, lineHeight = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1)
            Text(
                tab.count.toString(),
                color = countTone,
                fontSize = 14.sp,
                lineHeight = 14.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
            )
        }
        if (open) {
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(2.dp)
                    .background(scheme.onBackground),
            )
        }
    }
}

/** A linha de vazio de uma aba sem linhas: "Nenhuma tarefa aqui." / "Nenhuma thread aqui.". */
@Composable
internal fun StatusTabEmpty(text: String) {
    Text(
        text = text,
        modifier = Modifier.fillMaxWidth().padding(vertical = 18.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
