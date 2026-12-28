package app.braid.mobile.ui.connections

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.connections.ComposioKeyTexts
import app.braid.mobile.domain.connections.Connection
import app.braid.mobile.domain.connections.ConnectionStatus
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.connections.label
import app.braid.mobile.ui.documents.openOutside
import app.braid.mobile.ui.settings.SettingsIcons
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.Section

private const val ALERT_BG_ALPHA = 0.12f

/**
 * "Conexões" (Configurações > Conexões): contas externas no Composio para os agentes usarem e, sem depender dele, os outros
 * provedores de modelos que a pessoa acrescenta (ADR 0098).
 * Segue a gramática Editorial Caderno: cantos de 4dp, fios de 1dp, busca por traço inferior,
 * faixa plana de alerta para contas expiradas e linhas clicáveis para a tela de detalhe sem
 * conflito com os botões de ação.
 */
@Composable
fun ConnectionsScreen(
    onBack: () -> Unit,
    onOpenToolkit: (String) -> Unit,
    viewModel: ConnectionsViewModel = hiltViewModel(),
    customProviders: CustomProvidersViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    // O voltar do sistema faz o mesmo que a seta do topo: devolve as Configurações dentro do chat, não a página de baixo.
    BackHandler(onBack = onBack)
    LaunchedEffect(viewModel) {
        viewModel.links.collect { url ->
            safeHttpUrl(url)?.let { openOutside(context, it) }
        }
    }
    // O Composio abre fora do app e o usuário também pode voltar do detalhe: relê as contas ao retornar.
    LifecycleResumeEffect(viewModel) {
        viewModel.onResume()
        onPauseOrDispose { viewModel.onPause() }
    }
    ConnectionsContent(
        state = state,
        onBack = onBack,
        onRefresh = {
            viewModel.refresh()
            customProviders.load()
        },
        onQuery = viewModel::setQuery,
        onOpenToolkit = onOpenToolkit,
        keyActions =
            ComposioKeyActions(
                onReady = viewModel::keyReady,
                onChanged = viewModel::keyChanged,
                onRemoved = viewModel::keyRemoved,
            ),
        onConnect = viewModel::connect,
        onDisconnect = viewModel::disconnect,
        customProviders = { CustomProvidersSection(customProviders) },
    )
}

@Composable
fun ConnectionsContent(
    state: ConnectionsUiState,
    onBack: () -> Unit,
    onRefresh: () -> Unit,
    onQuery: (String) -> Unit,
    onOpenToolkit: (String) -> Unit,
    keyActions: ComposioKeyActions,
    onConnect: (String) -> Unit,
    onDisconnect: (Connection) -> Unit,
    customProviders: @Composable () -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding()
            .semantics { contentDescription = "Conexões" },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase != ConnectionsPhase.Loading,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                Heading(state)
                when (state.phase) {
                    ConnectionsPhase.Loading -> Message("Carregando conexões…")
                    ConnectionsPhase.Failed -> Message("Não foi possível carregar as conexões. Tente novamente.", alert = true)
                    ConnectionsPhase.Unconfigured ->
                        Section(ComposioKeyTexts.TITLE) {
                            state.notice?.takeIf { it.ok }?.let { EditorialNotice(it) }
                            ComposioKeySetup(keyActions.onReady)
                        }
                    ConnectionsPhase.Ready -> Accounts(state, keyActions, onOpenToolkit, onConnect, onDisconnect)
                }
                // No mesmo lugar em todos os estados do Composio: não dependem dele.
                customProviders()
                if (state.phase == ConnectionsPhase.Ready) Catalog(state, onQuery, onOpenToolkit, onConnect)
            }
        }
    }
}

/** O "Contas e provedores" em mono pequeno, o título "Conexões", o placar de ativas/expiradas e a apresentação. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Heading(state: ConnectionsUiState) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val activeCount = state.connections.count { it.status == ConnectionStatus.Active }
    val expiredCount = state.connections.size - activeCount
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = "CONTAS E PROVEDORES",
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                text = "Conexões",
                modifier = Modifier.semantics { heading() },
                color = scheme.onBackground,
                style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
            )
            if (state.phase == ConnectionsPhase.Ready) {
                val activeLabel = "$activeCount ${if (activeCount == 1) "ativa" else "ativas"}"
                Text(
                    text =
                        buildAnnotatedString {
                            withStyle(SpanStyle(color = tokens.brandAccent, fontWeight = FontWeight.Medium)) {
                                append(activeLabel.uppercase())
                            }
                            if (expiredCount > 0) {
                                append(" · ")
                                withStyle(SpanStyle(color = scheme.error)) {
                                    append("$expiredCount ${if (expiredCount == 1) "expirada" else "expiradas"}".uppercase())
                                }
                            }
                        },
                    color = scheme.onSurfaceVariant,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.5.sp,
                    lineHeight = 18.sp,
                    letterSpacing = 0.08.em,
                    modifier = Modifier.align(Alignment.Bottom),
                )
            }
        }
        Text(
            text =
                "Contas externas que o agente usa quando você pedir, autorizadas no Composio, e provedores de modelos que você adiciona. " +
                    "O app nunca vê a senha das suas contas.",
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }
}

@Composable
private fun Accounts(
    state: ConnectionsUiState,
    keyActions: ComposioKeyActions,
    onOpenToolkit: (String) -> Unit,
    onConnect: (String) -> Unit,
    onDisconnect: (Connection) -> Unit,
) {
    state.notice?.let { EditorialNotice(it) }
    val idle = state.busy == null
    val firstExpired = state.connections.firstOrNull { it.status != ConnectionStatus.Active }
    if (firstExpired != null) {
        ExpiredAlertBanner(
            connection = firstExpired,
            busy = state.busy,
            idle = idle,
            onReconnect = { onConnect(firstExpired.toolkit.slug) },
        )
    }
    ComposioKeySection(onChanged = keyActions.onChanged, onRemoved = keyActions.onRemoved)
    Section("Conectadas", count = state.connections.size.toString()) {
        if (state.connections.isEmpty()) {
            EmptyLine("Nenhuma conta ligada ainda.")
        } else {
            Column {
                HorizontalDivider(color = hairlineColor())
                state.connections.forEach { connection ->
                    ConnectionRow(connection, state, idle, onOpenToolkit, onConnect, onDisconnect)
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

@Composable
private fun Catalog(
    state: ConnectionsUiState,
    onQuery: (String) -> Unit,
    onOpenToolkit: (String) -> Unit,
    onConnect: (String) -> Unit,
) {
    Section("Adicionar serviço") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            UnderlineSearchField(
                query = state.query,
                placeholder = "Filtrar serviço (Gmail, Notion, Calendar…)",
                contentDescriptionText = "Filtrar serviço",
                onQuery = onQuery,
            )
            val toolkits = state.toolkits
            when {
                state.searchFailed -> EmptyLine(CONNECTIONS_FAILURE, alert = true)
                toolkits == null -> EmptyLine("Carregando serviços…")
                toolkits.isEmpty() -> EmptyLine("Nenhum serviço encontrado.")
                else ->
                    Column {
                        HorizontalDivider(color = hairlineColor())
                        toolkits.forEach { toolkit ->
                            ToolkitRow(
                                toolkit = toolkit,
                                connected = toolkit.slug in state.connectedSlugs,
                                busy = state.busy,
                                idle = state.busy == null,
                                onOpenToolkit = onOpenToolkit,
                                onConnect = onConnect,
                            )
                            HorizontalDivider(color = hairlineColor())
                        }
                    }
            }
        }
    }
}

@Composable
private fun ExpiredAlertBanner(
    connection: Connection,
    busy: String?,
    idle: Boolean,
    onReconnect: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .background(scheme.error.copy(alpha = ALERT_BG_ALPHA))
            .semantics { liveRegion = LiveRegionMode.Assertive },
    ) {
        Box(Modifier.width(2.dp).fillMaxHeight().background(scheme.error))
        Column(
            Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text =
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) {
                            append(connection.toolkit.name)
                        }
                        append(" precisa de nova autorização para voltar a funcionar no chat.")
                    },
                color = scheme.onBackground,
                fontSize = 13.5.sp,
                lineHeight = 19.sp,
            )
            EditorialActionButton(
                label = if (busy == connection.toolkit.slug) "Abrindo…" else "Reconectar",
                enabled = idle,
                tone = ActionTone.Danger,
                onClick = onReconnect,
            )
        }
    }
}

@Composable
private fun EmptyLine(
    text: String,
    alert: Boolean = false,
) {
    Text(
        text,
        modifier =
            Modifier.padding(vertical = 12.dp).semantics {
                if (alert) liveRegion = LiveRegionMode.Assertive
            },
        color = if (alert) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** Uma conta: o topo clicável abre os detalhes do serviço; embaixo ficam Reconectar e Desconectar sem conflito de toque. */
@Composable
private fun ConnectionRow(
    connection: Connection,
    state: ConnectionsUiState,
    idle: Boolean,
    onOpenToolkit: (String) -> Unit,
    onConnect: (String) -> Unit,
    onDisconnect: (Connection) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val name = connection.toolkit.name
    val confirming = state.confirming == connection.id
    val flawed = connection.status != ConnectionStatus.Active
    Column(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button) { onOpenToolkit(connection.toolkit.slug) }
                .padding(vertical = 2.dp)
                .semantics { contentDescription = "Ver detalhes de $name" },
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ToolkitLogo(connection.toolkit)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                    connection.alias?.let { alias ->
                        Text(
                            text = alias,
                            color = tokens.faint,
                            fontFamily = BraidMonoFont,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                StatusInline(
                    label = connection.status.label(),
                    active = connection.status == ConnectionStatus.Active,
                    danger = flawed,
                )
            }
            Text(
                text = "›",
                color = tokens.faint,
                fontSize = 18.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
        Row(Modifier.padding(start = LogoListSize + 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (flawed) {
                EditorialActionButton(
                    label = if (state.busy == connection.toolkit.slug) "Abrindo…" else "Reconectar",
                    enabled = idle,
                    tone = ActionTone.BrandOutline,
                    onClick = { onConnect(connection.toolkit.slug) },
                )
            }
            EditorialActionButton(
                label =
                    when {
                        state.busy == connection.id -> "Desconectando…"
                        confirming -> "Confirmar"
                        else -> "Desconectar"
                    },
                description = if (confirming) "Confirmar desconexão de $name" else "Desconectar $name",
                enabled = idle,
                tone = ActionTone.Danger,
                confirming = confirming,
                onClick = { onDisconnect(connection) },
            )
        }
    }
}

/** Um serviço do catálogo: o bloco da esquerda abre o detalhe do serviço; o botão da direita dispara Conectar/Outra conta. */
@Composable
private fun ToolkitRow(
    toolkit: Toolkit,
    connected: Boolean,
    busy: String?,
    idle: Boolean,
    onOpenToolkit: (String) -> Unit,
    onConnect: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier
                .weight(1f)
                .clickable(role = Role.Button) { onOpenToolkit(toolkit.slug) }
                .padding(vertical = 2.dp)
                .semantics { contentDescription = "Ver detalhes de ${toolkit.name}" },
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ToolkitLogo(toolkit)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(toolkit.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                toolkit.description?.let {
                    Text(
                        it,
                        color = scheme.onSurfaceVariant,
                        fontSize = 12.5.sp,
                        lineHeight = 18.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Text(
                text = "›",
                color = tokens.faint,
                fontSize = 18.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
        EditorialActionButton(
            label =
                when {
                    busy == toolkit.slug -> "Abrindo…"
                    connected -> "Outra conta"
                    else -> "Conectar"
                },
            description = (if (connected) "Conectar outra conta de " else "Conectar ") + toolkit.name,
            enabled = idle,
            tone = ActionTone.BrandOutline,
            icon = SettingsIcons.plug,
            onClick = { onConnect(toolkit.slug) },
        )
    }
}
