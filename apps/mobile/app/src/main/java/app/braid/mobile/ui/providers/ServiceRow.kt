package app.braid.mobile.ui.providers

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.domain.chat.providerMarkId
import app.braid.mobile.domain.machines.ComputerModel
import app.braid.mobile.domain.machines.LocalWay
import app.braid.mobile.domain.machines.MachineProgram
import app.braid.mobile.domain.machines.MachineTexts
import app.braid.mobile.domain.machines.WayState
import app.braid.mobile.domain.machines.wayText
import app.braid.mobile.domain.providers.BadgeIcon
import app.braid.mobile.domain.providers.CustomApi
import app.braid.mobile.domain.providers.CustomApiTexts
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.RowBadge
import app.braid.mobile.domain.providers.Service
import app.braid.mobile.domain.providers.customApiAddress
import app.braid.mobile.domain.providers.customApiSummary
import app.braid.mobile.domain.providers.rowBadges
import app.braid.mobile.domain.providers.wayStatus
import app.braid.mobile.ui.accesskeys.copyToClipboard
import app.braid.mobile.ui.chat.ChatIcons
import app.braid.mobile.ui.picker.BrandMark
import app.braid.mobile.ui.secret.SecretKeyField
import app.braid.mobile.ui.settings.SettingsIcons
import java.time.Instant

internal val TRIANGLE_ICON =
    listOf(
        SvgPart("m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"),
        SvgPart("M12 9v4"),
        SvgPart("M12 17h.01"),
    )
private val PERSON_ICON = listOf(SvgPart(svgCircle(12f, 8f, 5f)), SvgPart("M20 21a8 8 0 0 0-16 0"))

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val OpenDrop = 6.dp
private val PlateCorner = 10.dp
private val FieldShape = RoundedCornerShape(8.dp)
private val CommandCorner = 8.dp

/** O que a linha pede à página. */
internal data class ServiceRowActions(
    val onToggle: (String) -> Unit,
    val onType: (String, String) -> Unit,
    val onSave: (String) -> Unit,
    val onAskRemove: (String, KeyWay) -> Unit,
    val onFocused: () -> Unit,
    val onRequestModel: (ComputerModel) -> Unit,
    val onModelFocused: () -> Unit,
    val onEditApi: (String) -> Unit,
    val onAskRemoveApi: (String) -> Unit,
    val onApiFocused: () -> Unit,
)

/** O que a linha de uma API personalizada (ADR 0098) precisa além do serviço. */
internal data class CustomApiRowState(
    /** O botão que recebe o foco quando o formulário ou a confirmação fecha. */
    val focus: CustomApiFocus?,
    /** O cadastro aberto nesta linha; nulo quando ela só o mostra. */
    val form: (@Composable () -> Unit)?,
)

/** O que a linha "Modelos no computador" precisa além do serviço: o que a página sabe dos pedidos a caminho. */
internal data class ComputerRowState(
    /** O texto da busca; com ele a linha lista só os modelos que casam. */
    val query: String,
    /** Os pedidos a caminho (`computador|modelo`): o botão deles espera. */
    val sending: Set<String>,
    /** A falha do último pedido da pessoa, por modelo. */
    val errors: Map<String, String>,
    /** O modelo que recebe o foco depois de um pedido. */
    val focus: String?,
)

/** Um serviço: o logo, o nome e os selos; aberta, as vias de ligar, cada uma com a sua situação. */
@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun ServiceRow(
    service: Service,
    /** O programa local deste serviço em cada computador da pessoa que o conhece. */
    localWays: List<LocalWay>,
    /** O relógio do "visto há". */
    now: Instant,
    open: Boolean,
    /** Os formulários de chave desta linha, por provedor: um por via. */
    forms: Map<String, KeyForm>,
    /** O provedor da última chave enviada, enquanto ela confere. */
    sent: String?,
    /** O Claude Code do computador que roda o app está ligado (só na linha da Anthropic). */
    onHost: Boolean,
    /** Sem o vault não há como salvar. */
    canSave: Boolean,
    /** Só na linha "Modelos no computador". */
    computer: ComputerRowState?,
    /** Só na linha de uma API personalizada. */
    custom: CustomApiRowState?,
    takesFocus: Boolean,
    reduced: Boolean,
    actions: ServiceRowActions,
) {
    val scheme = MaterialTheme.colorScheme
    val focus = remember { FocusRequester() }
    val view = remember { BringIntoViewRequester() }
    // A linha que abre perto do pé sobe para não ficar atrás da busca.
    LaunchedEffect(open) {
        if (!open) return@LaunchedEffect
        // Um quadro depois, com as vias já medidas: a linha inteira sobe, não só o nome.
        withFrameNanos {}
        view.bringIntoView()
    }
    LaunchedEffect(takesFocus) {
        if (!takesFocus) return@LaunchedEffect
        focus.requestFocus()
        view.bringIntoView()
        actions.onFocused()
    }
    val turned by animateFloatAsState(if (open) 180f else 0f, if (reduced) snap() else tween(Motion.DURATION_SLOW_MS))
    Column(Modifier.fillMaxWidth().bringIntoViewRequester(view)) {
        Hairline()
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 72.dp)
                .focusRequester(focus)
                .clickable(role = Role.Button) { actions.onToggle(service.id) }
                .semantics {
                    if (open) {
                        collapse {
                            actions.onToggle(service.id)
                            true
                        }
                    } else {
                        expand {
                            actions.onToggle(service.id)
                            true
                        }
                    }
                }.padding(vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Plate(service, reduced)
            Column(Modifier.weight(1f)) {
                Text(service.name, color = scheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (badge in rowBadges(service)) Badge(badge)
                }
            }
            SvgIcon(BraidIcons.chevronDown, Modifier.rotate(turned), size = 20.dp, color = scheme.onSurfaceVariant)
        }
        if (open) {
            val models = service.computer
            if (models != null && computer != null) {
                ComputerWays(models, computer, reduced, actions)
            } else {
                Ways(service, localWays, now, forms, sent, onHost, canSave, custom, reduced, actions)
            }
        }
    }
}

/** O quadro do logo: tracejado enquanto não ligado, e o traço se fecha quando liga. */
@Composable
private fun Plate(
    service: Service,
    reduced: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    val line = scheme.outlineVariant
    val gap by animateDpAsState(
        if (service.connected) 0.dp else 3.dp,
        if (reduced) snap() else tween(Motion.DURATION_SCREEN_MS, easing = EaseOut),
    )
    val mark = if (service.local && service.api == null) "claude_code" else service.id
    val computer = service.computer != null
    Box(
        Modifier
            .size(40.dp)
            .background(scheme.surface, RoundedCornerShape(PlateCorner))
            .drawBehind {
                val width = 1.dp.toPx()
                val dash = if (gap > 0.dp) PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), gap.toPx())) else null
                drawRoundRect(
                    line,
                    topLeft = Offset(width / 2, width / 2),
                    size = Size(size.width - width, size.height - width),
                    cornerRadius = CornerRadius(PlateCorner.toPx()),
                    style = Stroke(width, pathEffect = dash),
                )
            },
        contentAlignment = Alignment.Center,
    ) {
        if (computer) {
            SvgIcon(SettingsIcons.monitor, size = 22.dp, color = scheme.onBackground)
        } else {
            BrandMark(providerMarkId(mark, BRAND_ART.keys), 22.dp)
        }
    }
}

@Composable
private fun Badge(badge: RowBadge) {
    val scheme = MaterialTheme.colorScheme
    val color = if (badge.alert) scheme.error else scheme.onSurfaceVariant
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        val icon =
            when (badge.icon) {
                BadgeIcon.Alert -> TRIANGLE_ICON
                BadgeIcon.Key -> SettingsIcons.key
                BadgeIcon.Account -> PERSON_ICON
                BadgeIcon.Computer -> SettingsIcons.monitor
                null -> null
            }
        if (icon != null) SvgIcon(icon, size = 16.dp, color = color)
        Text(
            badge.text,
            // O final da chave sozinho não diz o que é ao leitor de tela.
            Modifier.semantics { if (badge.mono) contentDescription = "Chave que termina em ${badge.text}" },
            color = color,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontFamily = if (badge.mono) BraidMonoFont else null,
        )
    }
}

/** O que abre embaixo da linha: entra de cima, 6 dp, com o recuo do logo. */
@Composable
internal fun WaysFrame(
    reduced: Boolean,
    content: @Composable () -> Unit,
) {
    val entrance = remember { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(Unit) { entrance.animateTo(1f, tween(Motion.DURATION_SLOW_MS, easing = EaseOut)) }
    Column(
        Modifier
            .fillMaxWidth()
            .graphicsLayer {
                alpha = entrance.value
                translationY = -OpenDrop.toPx() * (1f - entrance.value)
            }.padding(start = 52.dp, bottom = 12.dp),
    ) {
        content()
    }
}

@Composable
private fun Ways(
    service: Service,
    localWays: List<LocalWay>,
    now: Instant,
    forms: Map<String, KeyForm>,
    sent: String?,
    onHost: Boolean,
    canSave: Boolean,
    custom: CustomApiRowState?,
    reduced: Boolean,
    actions: ServiceRowActions,
) {
    WaysFrame(reduced) {
        if (onHost) HostWayItem()
        for (way in localWays) key(way.machineId) { LocalWayItem(way, now) }
        service.plan?.let { KeyWayItem(service, KeyWay.Plan, it, forms[it.id], sent == it.id, canSave, actions) }
        service.api?.let { KeyWayItem(service, KeyWay.Key, it, forms[it.id], sent == it.id, canSave, actions) }
        val config = service.api?.custom
        if (config != null && custom != null) CustomApiItem(service, config, custom, actions)
    }
}

/** O cadastro de uma API personalizada: o endereço, o formato e os modelos, com "Editar" e "Remover API". */
@Composable
private fun CustomApiItem(
    service: Service,
    config: CustomApi,
    state: CustomApiRowState,
    actions: ServiceRowActions,
) {
    val edit = remember { FocusRequester() }
    val remove = remember { FocusRequester() }
    LaunchedEffect(state.focus) {
        val target =
            when (state.focus) {
                CustomApiFocus.Edit(service.id) -> edit
                CustomApiFocus.Remove(service.id) -> remove
                else -> return@LaunchedEffect
            }
        withFrameNanos {}
        target.requestFocus()
        actions.onApiFocused()
    }
    Way {
        if (state.form != null) {
            state.form.invoke()
            return@Way
        }
        WayLine(SettingsIcons.plug, customApiAddress(config), customApiSummary(config))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ProvidersButton(
                CustomApiTexts.EDIT,
                ButtonTone.Ghost,
                onClick = { actions.onEditApi(service.id) },
                modifier = Modifier.focusRequester(edit),
                description = CustomApiTexts.editLabel(service.name),
            )
            ProvidersButton(
                CustomApiTexts.REMOVE,
                ButtonTone.Ghost,
                onClick = { actions.onAskRemoveApi(service.id) },
                modifier = Modifier.focusRequester(remove),
                description = CustomApiTexts.removeLabel(service.name),
            )
        }
    }
}

/** O Claude Code do computador que roda o app (ADR 0037): pronto, e não depende do app do computador. */
@Composable
private fun HostWayItem() {
    Way {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            WayLine(SettingsIcons.monitor, MachineProgram.Claude.wayName, MachineTexts.WAY_HOST, Modifier.weight(1f))
            Ready()
        }
    }
}

/** O programa local de um computador: pronto, sem conta (com o comando oficial de entrar), não instalado ou com o computador desligado. */
@Composable
private fun LocalWayItem(
    way: LocalWay,
    now: Instant,
) {
    Way {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            WayLine(SettingsIcons.monitor, way.program.wayName, wayText(way, now), Modifier.weight(1f))
            if (way.state == WayState.Ready) Ready()
        }
        way.command?.let { CommandBox(it) }
    }
}

/** O comando para a pessoa rodar no terminal, com o botão de copiar. */
@Composable
private fun CommandBox(command: String) {
    val scheme = MaterialTheme.colorScheme
    val context = LocalContext.current
    var copied by remember(command) { mutableStateOf(false) }
    val shape = RoundedCornerShape(CommandCorner)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .background(scheme.surface, shape)
            .border(1.dp, scheme.outlineVariant, shape)
            .padding(start = 14.dp, end = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(command, Modifier.weight(1f), color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontFamily = BraidMonoFont)
        Box(
            Modifier
                .size(44.dp)
                .clip(RoundedCornerShape(CommandCorner))
                .clickable(role = Role.Button) { copied = copyToClipboard(context, command, command, sensitive = false) }
                .semantics { contentDescription = MachineTexts.copyLabel(command) },
            contentAlignment = Alignment.Center,
        ) {
            SvgIcon(if (copied) BraidIcons.check else ChatIcons.copy, size = 18.dp, color = scheme.onSurfaceVariant)
        }
        // Só para o leitor de tela: o que o botão acabou de fazer.
        Box(
            Modifier.size(1.dp).semantics {
                liveRegion = LiveRegionMode.Polite
                contentDescription = if (copied) MachineTexts.COPIED else ""
            },
        )
    }
}

@Composable
internal fun Way(content: @Composable () -> Unit) {
    Hairline(MaterialTheme.colorScheme.outline)
    Column(Modifier.padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
}

@Composable
private fun WayLine(
    icon: List<SvgPart>,
    title: String,
    status: String,
    modifier: Modifier = Modifier,
    alert: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        modifier.heightIn(min = 48.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(icon, size = 20.dp, color = scheme.onSurfaceVariant)
        Column {
            Text(title, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
            Text(status, color = if (alert) scheme.error else scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
        }
    }
}

@Composable
private fun Ready() {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.heightIn(min = 44.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(BraidIcons.check, size = 16.dp, color = scheme.onBackground)
        Text(MachineTexts.READY, color = scheme.onBackground, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun KeyWayItem(
    service: Service,
    way: KeyWay,
    entry: Provider,
    form: KeyForm?,
    sent: Boolean,
    canSave: Boolean,
    actions: ServiceRowActions,
) {
    val of = if (way == KeyWay.Plan) ProvidersTexts.PLAN_ACTION_OF else service.of
    val status = wayStatus(way, entry, service.tool)
    val icon = if (way == KeyWay.Plan) PERSON_ICON else SettingsIcons.key
    val title = if (way == KeyWay.Plan) ProvidersTexts.PLAN_WAY else ProvidersTexts.KEY_WAY

    Way {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            WayLine(icon, title, status.text, Modifier.weight(1f), status.alert)
            if (entry.hasKey) {
                ProvidersButton(
                    ProvidersTexts.REMOVE,
                    ButtonTone.Ghost,
                    onClick = { actions.onAskRemove(entry.id, way) },
                    description = ProvidersTexts.removeLabel(of),
                )
            }
        }
        KeyFormFields(
            service,
            way,
            entry,
            form ?: KeyForm(entry.id),
            sent,
            canSave,
            onType = { actions.onType(entry.id, it) },
            onSave = { actions.onSave(entry.id) },
        )
    }
}

/** Onde a chave é colada, à vista na linha aberta. O valor não volta a ser mostrado nem sai da memória além do envio. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun KeyFormFields(
    service: Service,
    way: KeyWay,
    entry: Provider,
    form: KeyForm,
    sent: Boolean,
    canSave: Boolean,
    onType: (String) -> Unit,
    onSave: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val reading = form.view(entry, canSave, sent)
    val of = if (way == KeyWay.Plan) ProvidersTexts.PLAN_OF else service.of
    val label = if (entry.hasKey) ProvidersTexts.newKeyField(of) else ProvidersTexts.keyField(of)
    val view = remember { BringIntoViewRequester() }
    val keyboard = WindowInsets.ime.getBottom(LocalDensity.current)
    var focused by remember { mutableStateOf(false) }
    // O formulário inteiro, com "Salvar", fica acima do teclado e da busca quando um aviso o faz crescer. Com o teclado, só o
    // do campo com o foco sobe: a linha do OpenCode tem dois formulários, e os dois brigariam.
    LaunchedEffect(reading.message) {
        if (reading.message == null) return@LaunchedEffect
        withFrameNanos {}
        view.bringIntoView()
    }
    LaunchedEffect(keyboard, focused) {
        if (!focused) return@LaunchedEffect
        withFrameNanos {}
        view.bringIntoView()
    }
    Column(
        Modifier.fillMaxWidth().onFocusChanged { focused = it.hasFocus }.bringIntoViewRequester(view),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(label, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
        SecretKeyField(
            value = form.draft.value,
            onValueChange = onType,
            description = label,
            onDone = onSave,
            placeholder = ProvidersTexts.KEY_PLACEHOLDER,
            shape = FieldShape,
            minHeight = 48.dp,
            invalid = reading.message != null,
        )
        reading.message?.let {
            Text(
                it,
                Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                color = scheme.error,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        Text(
            when {
                way == KeyWay.Plan -> ProvidersTexts.PLAN_HELP
                service.custom -> CustomApiTexts.ROW_KEY_HELP
                service.tool -> ProvidersTexts.toolHelp(service.who)
                else -> ProvidersTexts.keyHelp(service.who)
            },
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        Row {
            ProvidersButton(
                reading.button,
                ButtonTone.Primary,
                onClick = onSave,
                enabled = reading.enabled,
                description = ProvidersTexts.saveLabel(of),
            )
        }
    }
}
