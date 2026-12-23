package app.braid.mobile.ui.picker

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.chat.companyMarkId
import app.braid.mobile.ui.taskedit.TaskEditIcons

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val MenuTop = 74.dp
private val MenuCorner = 18.dp

/** O menu dos agentes, que abre do botão do alvo, com um véu sobre o resto da folha. */
@Composable
internal fun AgentMenu(
    menu: AgentMenuModel,
    current: String,
    width: Dp,
    maxHeight: Dp,
    reduced: Boolean,
    onPick: (String) -> Unit,
    onClose: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val hairline = braidTokens().hairline
    val open = remember { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(Unit) { open.animateTo(1f, tween(Motion.AGENT_MENU_MS, easing = EaseOut)) }
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier
                .fillMaxSize()
                .padding(top = MenuTop)
                .background(scheme.surface.copy(alpha = 0.55f))
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onClose)
                .semantics { contentDescription = PickerTexts.CLOSE_MENU },
        )
        val shape = RoundedCornerShape(MenuCorner)
        Column(
            Modifier
                .offset(x = 12.dp, y = MenuTop)
                .width(width)
                .heightIn(max = maxHeight)
                .graphicsLayer {
                    transformOrigin = TransformOrigin(32.dp.toPx() / size.width, 0f)
                    alpha = open.value
                    scaleX = 0.94f + 0.06f * open.value
                    scaleY = scaleX
                    translationY = -6.dp.toPx() * (1f - open.value)
                }.shadow(12.dp, shape)
                .clip(shape)
                .background(scheme.surface)
                .border(1.dp, scheme.outline, shape)
                .semantics { paneTitle = PickerTexts.MENU },
        ) {
            // Só os alvos rolam; o pé fica sempre à vista.
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(6.dp)) {
                Targets(menu, current, hairline, onPick)
            }
            if (menu.status == AgentsStatus.Ready) Footer(menu, hairline)
        }
    }
}

@Composable
private fun Targets(
    menu: AgentMenuModel,
    current: String,
    hairline: Color,
    onPick: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    menu.groups.filter { it.isNotEmpty() }.forEachIndexed { index, group ->
        if (index > 0) {
            Box(
                Modifier
                    .padding(vertical = 6.dp)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(hairline),
            )
        }
        for (item in group) MenuRow(item, item.key == current) { onPick(item.key) }
    }
    if (menu.status == AgentsStatus.Loading) {
        Text(
            PickerTexts.AGENTS_LOADING,
            Modifier.padding(12.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
        )
    }
    if (menu.status == AgentsStatus.Failed) {
        Text(
            PickerTexts.AGENTS_FAILED,
            Modifier.padding(12.dp).semantics { liveRegion = LiveRegionMode.Assertive },
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
        )
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(12.dp))
                .clickable(role = Role.Button, onClick = menu.onRetry)
                .padding(horizontal = 12.dp),
            contentAlignment = Alignment.CenterStart,
        ) { Text(PickerTexts.RETRY, color = scheme.onBackground, fontSize = 16.sp) }
    }
}

@Composable
private fun Footer(
    menu: AgentMenuModel,
    hairline: Color,
) {
    Box(Modifier.fillMaxWidth().height(1.dp).background(hairline))
    Column(Modifier.padding(6.dp)) {
        MenuAction(BraidIcons.plus, PickerTexts.CREATE_AGENT, menu.onCreate)
        menu.edit?.let { MenuAction(TaskEditIcons.pencil, PickerTexts.editAgent(it.name), it.onEdit) }
    }
}

@Composable
private fun MenuAction(
    icon: List<SvgPart>,
    label: String,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(icon, size = 20.dp, color = scheme.onBackground)
        Text(label, color = scheme.onBackground, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun MenuRow(
    item: AgentMenuItem,
    on: Boolean,
    onPick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 58.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (on) scheme.surfaceVariant else scheme.surface)
            .selectable(selected = on, role = Role.RadioButton, onClick = onPick)
            .clearAndSetSemantics {
                contentDescription = "${item.name}: ${item.whenToUse}. ${item.modelName}"
                selected = on
                role = Role.RadioButton
                onClick {
                    onPick()
                    true
                }
            }.padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AgentIcon(item.icon, color = scheme.onBackground)
        Column(Modifier.weight(1f)) {
            Text(
                item.name,
                color = scheme.onBackground,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                item.whenToUse,
                color = scheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (on) SvgIcon(BraidIcons.check, size = 20.dp, color = scheme.onBackground)
        val company = item.company
        if (company != null) {
            BrandMark(companyMarkId(company, BRAND_ART.keys), 20.dp)
        } else {
            SvgIcon(LINK_ICON, modifier = Modifier.size(20.dp), size = 20.dp, color = scheme.onSurfaceVariant)
        }
    }
}
