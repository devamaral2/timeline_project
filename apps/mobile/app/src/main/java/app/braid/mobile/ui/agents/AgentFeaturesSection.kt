package app.braid.mobile.ui.agents

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.domain.agents.AgentDraft
import app.braid.mobile.domain.agents.AgentPermission
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.FeatureItem
import app.braid.mobile.domain.agents.FeatureTab
import app.braid.mobile.domain.agents.InstalledSkill
import app.braid.mobile.domain.agents.featureTabs
import app.braid.mobile.domain.agents.permissionsOf
import app.braid.mobile.ui.documents.DocumentIcons

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/** A descrição de uma skill não é do app e pode ser longa: inteira, ela está nos arquivos dela. */
private const val HINT_LINES = 2

/** O mais, traço a traço: sem o que fica em pé, ele é o menos. */
private val FLAT = BraidIcons.plus.take(1)
private val UPRIGHT = BraidIcons.plus.drop(1)

/** As cinco permissões do agente (ADR 0109): cada uma liga e desliga, de uma vez, os recursos dela. */
@Composable
internal fun AgentPermissions(
    draft: AgentDraft,
    reduced: Boolean,
    onChange: (AgentPermission, Boolean) -> Unit,
) {
    val outline = MaterialTheme.colorScheme.outline
    val lit = permissionsOf(draft)
    Column(
        Modifier
            .padding(top = 8.dp)
            .fillMaxWidth()
            .border(1.dp, outline, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp),
    ) {
        for (permission in AgentPermission.entries) {
            if (permission.ordinal > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(outline))
            val item = FeatureItem(permission.code, permission.label, permission.hint, permission in lit, installed = false)
            FeatureSwitch(item, reduced) { on -> onChange(permission, on) }
        }
    }
}

/** O que o agente usa, uma linha por tipo (ADR 0108): cada uma abre o painel na aba dela. Embaixo, as instruções que ele recebe. */
@Composable
internal fun AgentFeatures(
    draft: AgentDraft,
    skills: List<InstalledSkill>,
    viewModel: AgentFormViewModel,
) {
    Section(AgentTexts.FEATURES_TITLE, AgentTexts.FEATURES_HINT) {
        featureTabs(draft, skills).forEachIndexed { index, state ->
            if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(MaterialTheme.colorScheme.outline))
            CardRow(state.tab.title, state.tab.icon, state.count) { viewModel.openFeatures(state.tab) }
        }
    }
    Section(AgentTexts.INSTRUCTIONS_TITLE, AgentTexts.INSTRUCTIONS_HINT) {
        CardRow(AgentTexts.OPEN_AGENT_FILE, BraidIcons.fileText, count = null, viewModel::openAgentFile)
    }
}

internal val FeatureTab.icon: List<SvgPart>
    get() =
        when (this) {
            FeatureTab.Skills -> DocumentIcons.skill
            FeatureTab.Mcp -> BraidIcons.mcp
            FeatureTab.Tools -> BraidIcons.toolbox
            FeatureTab.Commands -> BraidIcons.squareSlash
        }

@Composable
private fun Section(
    title: String,
    hint: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.padding(top = 24.dp).fillMaxWidth()) {
        Text(
            title,
            Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = SmallText,
            fontWeight = FontWeight.SemiBold,
        )
        Text(hint, Modifier.padding(top = 2.dp, bottom = 8.dp), color = scheme.onSurfaceVariant, style = SmallText)
        Column(Modifier.fillMaxWidth().clip(shape).border(1.dp, scheme.outline, shape), content = content)
    }
}

/** Uma linha que leva a outra tela: um tipo de recurso, com a conta dele, ou o arquivo do agente. */
@Composable
private fun CardRow(
    label: String,
    icon: List<SvgPart>,
    count: String?,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(icon, size = 20.dp, color = scheme.onBackground, strokeWidth = 1.75f)
        Text(
            label,
            Modifier.weight(1f),
            color = scheme.onBackground,
            fontSize = 16.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.Medium,
        )
        if (count != null) Text(count, color = scheme.onSurfaceVariant, style = SmallText)
        SvgIcon(BraidIcons.chevronRight, size = 18.dp, color = scheme.onSurfaceVariant)
    }
}

/** Um recurso, ou uma permissão, na linha inteira. */
@Composable
internal fun FeatureSwitch(
    item: FeatureItem,
    reduced: Boolean,
    /** O nome é o que o agente usa (uma skill, um servidor, um comando), não um texto do app. */
    code: Boolean = false,
    /** Uma skill tem um botão ao lado do sinal, e um texto que não é do app. */
    skill: Boolean = false,
    onChange: (Boolean) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .toggleable(value = item.on, role = Role.Switch, onValueChange = onChange)
            .padding(vertical = 7.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(end = if (skill) 44.dp else 0.dp)) {
            Text(
                item.label,
                color = if (item.on) scheme.onBackground else scheme.onSurfaceVariant,
                fontFamily = if (code) BraidMonoFont else null,
                fontSize = if (code) 14.sp else 15.sp,
                lineHeight = 21.sp,
                fontWeight = FontWeight.Medium,
            )
            Text(
                item.hint,
                color = scheme.onSurfaceVariant,
                style = SmallText,
                maxLines = if (skill) HINT_LINES else Int.MAX_VALUE,
                overflow = TextOverflow.Ellipsis,
            )
            val extra = if (item.created) AgentTexts.CREATED_SKILL else item.condition?.label
            if (item.tags.isNotEmpty() || extra != null) {
                val tags = SpanStyle(color = scheme.onSurfaceVariant, fontFamily = BraidMonoFont, fontSize = 13.sp)
                val meta =
                    buildAnnotatedString {
                        withStyle(tags) { append(item.tags.joinToString(" ") { "#$it" }) }
                        if (item.tags.isNotEmpty() && extra != null) append(" · ")
                        append(extra.orEmpty())
                    }
                Text(meta, Modifier.padding(top = 2.dp), color = scheme.onBackground, style = SmallText)
            }
        }
        Sign(item.on, reduced)
    }
}

/** O sinal diz o que o toque faz: menos tira o que está ligado, mais põe o que está de fora. */
@Composable
private fun Sign(
    on: Boolean,
    reduced: Boolean,
) {
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    val upright by animateFloatAsState(
        if (on) 0f else 1f,
        if (reduced) snap() else tween(Motion.DURATION_FAST_MS, easing = EaseOut),
        label = "feature-sign",
    )
    Box(Modifier.padding(horizontal = 2.dp)) {
        SvgIcon(FLAT, size = 20.dp, color = color, strokeWidth = 1.75f)
        SvgIcon(UPRIGHT, Modifier.graphicsLayer { scaleY = upright }, size = 20.dp, color = color, strokeWidth = 1.75f)
    }
}
