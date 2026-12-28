package app.braid.mobile.ui.providers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.companyMarkId
import app.braid.mobile.domain.machines.ComputerGroup
import app.braid.mobile.domain.machines.ComputerModel
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.ModelRequestAction
import app.braid.mobile.domain.machines.computerHint
import app.braid.mobile.domain.machines.isCatalogGroup
import app.braid.mobile.domain.machines.narrowToQuery
import app.braid.mobile.domain.machines.searchesOllama
import app.braid.mobile.domain.providers.ComputerModelsInput
import app.braid.mobile.ui.picker.BrandMark
import app.braid.mobile.ui.taskdetail.DetailIcons

private val PlateShape = RoundedCornerShape(10.dp)

/** O alvo de toque mínimo de um botão de modelo: 48 dp, como pede o TalkBack e o desenho. */
private val TouchTarget = 48.dp

/** O anel que enche enquanto baixa: 2 dp, 3 dp para fora da placa. */
private val RingGap = 3.dp
private const val FULL_TURN = 360f
private const val PERCENT_FULL = 100f

/**
 * O que a linha "Modelos no computador" abre (spec #524, ticket #533; ADR 0100), como o `computer-models-row.tsx` do web: a nota,
 * a busca de outros modelos no Ollama e, por computador, o que ele tem de modelos, o que cada um pede e em que ponto está, e os
 * pedidos de baixar, parar e excluir; sem computador, os sugeridos. O modelo pronto se escolhe no seletor da conversa (ADR 0093).
 * Onde o web abre a janela de instalar o programa dos modelos, o celular só diz onde instalar.
 */
@Composable
internal fun ComputerWays(
    computer: ComputerModelsInput,
    state: ComputerRowState,
    reduced: Boolean,
    actions: ServiceRowActions,
) {
    val groups = if (state.query.isNotBlank()) narrowToQuery(computer.groups, state.query) else computer.groups
    // Com a busca no Ollama andando, os resultados tomam o lugar da lista.
    val listing = state.query.isNotBlank() || !searchesOllama(state.ollama.query)
    WaysFrame(reduced) {
        Way {
            Hint(computerHint(computer.groups, computer.machines))
            if (!state.online) {
                if (computer.machines > 0) Hint(ComputerModelTexts.INSTALL_OFFER)
                Hint(ComputerModelTexts.INSTALL_ELSEWHERE)
            }
            if (state.query.isBlank()) OllamaSearchBox(state, actions)
        }
        if (listing) for (group in groups) key(group.machineId) { MachineModels(group, state, actions) }
    }
}

@Composable
private fun Hint(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
}

/** Um computador: o nome e se está ligado, e a lista dos modelos dele. */
@Composable
private fun MachineModels(
    group: ComputerGroup,
    state: ComputerRowState,
    actions: ServiceRowActions,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Way {
        // O catálogo (sem computador nenhum) não é de máquina: não há cabeçalho com nome nem estado.
        if (!isCatalogGroup(group)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                val dot = Modifier.size(8.dp)
                Box(if (group.online) dot.background(tokens.brand, CircleShape) else dot.border(1.dp, scheme.onSurfaceVariant, CircleShape))
                Text(
                    ComputerModelTexts.machineHeading(group.machineName, group.status),
                    color = if (group.online) scheme.onBackground else scheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        val listLabel =
            if (isCatalogGroup(
                    group,
                )
            ) {
                ComputerModelTexts.CATALOG_MODELS
            } else {
                ComputerModelTexts.machineModels(group.machineName)
            }
        Column(Modifier.fillMaxWidth().semantics { contentDescription = listLabel }) {
            for (model in group.models) {
                key(model.key) {
                    ModelItem(
                        model,
                        model.key in state.sending,
                        state.errors[model.key],
                        state.focus == model.key,
                        state.discardFocus == model.key,
                        actions,
                    )
                }
            }
        }
    }
}

/** Um modelo: a placa com o anel do progresso, o nome, o estado e o botão que pede ao computador. */
@Composable
private fun ModelItem(
    model: ComputerModel,
    sending: Boolean,
    error: String?,
    takesFocus: Boolean,
    discardTakesFocus: Boolean,
    actions: ServiceRowActions,
) {
    val scheme = MaterialTheme.colorScheme
    val row = remember { FocusRequester() }
    val button = remember { FocusRequester() }
    val trash = remember { FocusRequester() }
    val action = model.action
    // O botão que pediu foi trocado (ou saiu): o foco fica no que o substituiu, ou na linha do modelo.
    LaunchedEffect(takesFocus) {
        if (!takesFocus) return@LaunchedEffect
        withFrameNanos {}
        runCatching { if (action != null) button.requestFocus() else row.requestFocus() }
        actions.onModelFocused()
    }
    // A confirmação de excluir foi cancelada: o foco volta à lixeira de onde ela saiu.
    LaunchedEffect(discardTakesFocus) {
        if (!discardTakesFocus) return@LaunchedEffect
        withFrameNanos {}
        runCatching { trash.requestFocus() }
        actions.onDiscardFocused()
    }
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 64.dp)
            .padding(vertical = 8.dp)
            .focusRequester(row)
            .focusable(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ModelPlate(model)
        Column(Modifier.weight(1f)) {
            Text(model.name, color = scheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
            model.description?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp) }
            Text(model.needs, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
            // O leitor de tela lê o estado quando ele muda, menos o percentual: a cada releitura seria um aviso novo.
            Column(
                Modifier.semantics(mergeDescendants = true) { if (model.percent == null) liveRegion = LiveRegionMode.Polite },
            ) {
                model.status?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp) }
                model.pending?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp) }
                model.failure?.let { Text(it, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp) }
            }
            error?.let {
                Text(
                    it,
                    Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                    color = scheme.error,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
        }
        if (action != null) {
            // Enquanto o pedido vai, o botão fica como está e não repete o pedido.
            val click = { if (!sending) actions.onRequestModel(model) }
            when (action.kind) {
                ModelRequestAction.Download ->
                    ProvidersButton(
                        action.text,
                        ButtonTone.Outline,
                        onClick = click,
                        modifier = Modifier.heightIn(min = TouchTarget).focusRequester(button),
                        description = action.label,
                        enabled = !sending,
                    )
                ModelRequestAction.Stop, ModelRequestAction.Delete ->
                    CancelButton(
                        action.label,
                        !sending,
                        click,
                        Modifier.focusRequester(button),
                    )
            }
        }
        model.discard?.let { discard ->
            IconButton(
                DetailIcons.trash,
                discard.label,
                !sending,
                { if (!sending) actions.onDiscardModel(model) },
                Modifier.focusRequester(trash),
            )
        }
    }
}

/** O X que para o download ou cancela o pedido: só o ícone, com o nome acessível do botão. */
@Composable
private fun CancelButton(
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier,
) = IconButton(BraidIcons.close, label, enabled, onClick, modifier)

/** Um botão só de ícone, de 48 dp, com o nome acessível [label]. */
@Composable
private fun IconButton(
    icon: List<SvgPart>,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier,
) {
    Box(
        modifier
            .size(TouchTarget)
            .clip(RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        SvgIcon(icon, size = 18.dp, color = MaterialTheme.colorScheme.onBackground)
    }
}

/** A placa com o logo de quem fez o modelo: tracejada até ficar pronto, e o anel enche enquanto baixa. */
@Composable
private fun ModelPlate(model: ComputerModel) {
    val scheme = MaterialTheme.colorScheme
    val line = scheme.outlineVariant
    val ring = scheme.onBackground
    val percent = model.percent
    Box(
        Modifier
            .size(36.dp)
            .background(scheme.surface, PlateShape)
            .drawBehind {
                val width = 1.dp.toPx()
                val dash = if (model.ready) null else PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
                drawRoundRect(
                    line,
                    topLeft = Offset(width / 2, width / 2),
                    size = Size(size.width - width, size.height - width),
                    cornerRadius = CornerRadius(PlateShape.topStart.toPx(size, this)),
                    style = Stroke(width, pathEffect = dash),
                )
                if (percent != null) {
                    val gap = RingGap.toPx()
                    val stroke = 2.dp.toPx()
                    drawArc(
                        ring,
                        startAngle = -90f,
                        sweepAngle = FULL_TURN * percent / PERCENT_FULL,
                        useCenter = false,
                        topLeft = Offset(-gap + stroke / 2, -gap + stroke / 2),
                        size = Size(size.width + (gap - stroke / 2) * 2, size.height + (gap - stroke / 2) * 2),
                        style = Stroke(stroke, cap = StrokeCap.Round),
                    )
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        BrandMark(companyMarkId(model.companyId, BRAND_ART.keys), 20.dp)
    }
}
